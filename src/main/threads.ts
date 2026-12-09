import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type {
  Options,
  PermissionResult,
  Query,
  SDKMessage,
  SDKUserMessage,
  SlashCommand
} from '@anthropic-ai/claude-agent-sdk'
import type {
  AssistantBlock,
  HistoryItem,
  ImageAttachment,
  PermissionModeName,
  SessionHistory,
  SessionSummary,
  SlashCommandInfo,
  StartThreadOptions,
  TaskKind,
  ThreadEvent,
  ThreadState
} from '../shared/types'

type Sdk = typeof import('@anthropic-ai/claude-agent-sdk')

// The SDK is an ES module, so it is loaded with import() and only once.
let sdkPromise: Promise<Sdk> | undefined
function loadSdk(): Promise<Sdk> {
  sdkPromise ??= import('@anthropic-ai/claude-agent-sdk')
  return sdkPromise
}

/** Messages typed by the user, handed to the SDK one by one as they arrive. */
class InputQueue implements AsyncIterable<SDKUserMessage> {
  private items: SDKUserMessage[] = []
  private waiter: ((result: IteratorResult<SDKUserMessage>) => void) | undefined
  private closed = false

  push(message: SDKUserMessage): void {
    if (this.waiter) {
      const waiter = this.waiter
      this.waiter = undefined
      waiter({ value: message, done: false })
    } else {
      this.items.push(message)
    }
  }

  close(): void {
    this.closed = true
    this.waiter?.({ value: undefined, done: true })
    this.waiter = undefined
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: () => {
        const item = this.items.shift()
        if (item) return Promise.resolve({ value: item, done: false })
        if (this.closed) return Promise.resolve({ value: undefined, done: true })
        return new Promise((resolve) => {
          this.waiter = resolve
        })
      }
    }
  }
}

interface PendingApproval {
  input: Record<string, unknown>
  resolve: (result: PermissionResult) => void
}

interface Thread {
  id: string
  state: ThreadState
  query: Query
  input: InputQueue
  pending: Map<string, PendingApproval>
  /** Subagents and background commands that have started and not ended. */
  runningTasks: Set<string>
  stderrTail: string
}

/**
 * Environment for the Claude Code subprocess: the app's own environment, minus
 * the markers a parent Claude Code session leaves behind (they only exist when
 * the app is started from inside such a session, as during development).
 * Login is left entirely to Claude Code: nothing here reads a credential.
 */
function childEnv(): Record<string, string | undefined> {
  const env = { ...process.env }
  delete env.CLAUDECODE
  delete env.CLAUDE_CODE_ENTRYPOINT
  delete env.CLAUDE_CODE_SSE_PORT
  return env
}

/**
 * In a packaged app, code lives in an archive (app.asar) that the operating
 * system cannot run programs from. The SDK looks for its Claude Code binary
 * there and fails with "spawn ENOTDIR". The packager also puts a real copy
 * next to the archive (app.asar.unpacked): point the SDK at that one.
 * In development this path does not exist and the SDK finds its binary itself.
 */
function unpackedClaudePath(): string | undefined {
  const binary = process.platform === 'win32' ? 'claude.exe' : 'claude'
  const candidate = join(
    process.resourcesPath,
    'app.asar.unpacked',
    'node_modules',
    '@anthropic-ai',
    `claude-agent-sdk-${process.platform}-${process.arch}`,
    binary
  )
  return existsSync(candidate) ? candidate : undefined
}

/**
 * Test-only knob: AMORIDE_SETTING_SOURCES=project,local leaves out the user's
 * own settings, so their allow rules do not pre-approve tool calls and the
 * approval card can be exercised. Unset in normal use: all settings load.
 */
function settingSourcesOverride(): Options['settingSources'] {
  const raw = process.env.AMORIDE_SETTING_SOURCES
  if (raw === undefined) return undefined
  const known = ['user', 'project', 'local'] as const
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter((part): part is (typeof known)[number] => (known as readonly string[]).includes(part))
}

const IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
const MAX_IMAGES = 5
/** About 5 MB of image, counted in base64 characters. */
const MAX_IMAGE_BASE64 = 7_000_000

function taskKind(taskType: string | undefined): TaskKind {
  if (taskType === 'local_agent') return 'agent'
  if (taskType === 'local_bash') return 'shell'
  return 'other'
}

/** Some skill descriptions run to a thousand characters. A menu row shows one line. */
const COMMAND_DESCRIPTION_LIMIT = 240

function commandInfo(command: SlashCommand): SlashCommandInfo {
  const description = command.description.replace(/\s+/g, ' ').trim()
  return {
    name: command.name,
    description:
      description.length > COMMAND_DESCRIPTION_LIMIT
        ? `${description.slice(0, COMMAND_DESCRIPTION_LIMIT - 1)}…`
        : description,
    argumentHint: command.argumentHint,
    aliases: command.aliases ?? [],
    builtin: command.builtin === true
  }
}

/** A long session is shown from its most recent items only. */
const HISTORY_LIMIT = 300

interface HistoryBlock {
  type?: string
  text?: unknown
  name?: unknown
  input?: unknown
}

function textBlocks(content: unknown): string[] {
  if (!Array.isArray(content)) return []
  return (content as HistoryBlock[])
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text as string)
}

export type ThreadEventSink = (threadId: string, event: ThreadEvent) => void

export class ThreadManager {
  private threads = new Map<string, Thread>()

  constructor(private readonly emit: ThreadEventSink) {}

  async start(options: StartThreadOptions): Promise<string> {
    const sdk = await loadSdk()
    const id = randomUUID()
    const input = new InputQueue()
    const pending = new Map<string, PendingApproval>()

    const sdkOptions: Options = {
      cwd: options.cwd,
      resume: options.resume,
      permissionMode: options.permissionMode,
      includePartialMessages: true,
      settingSources: settingSourcesOverride(),
      pathToClaudeCodeExecutable: unpackedClaudePath(),
      systemPrompt: { type: 'preset', preset: 'claude_code' },
      env: childEnv(),
      stderr: (data) => {
        const thread = this.threads.get(id)
        if (thread) thread.stderrTail = (thread.stderrTail + data).slice(-2000)
      },
      canUseTool: (toolName, toolInput, context) =>
        new Promise<PermissionResult>((resolve) => {
          const requestId = context.requestId
          pending.set(requestId, { input: toolInput, resolve })
          this.emit(id, {
            kind: 'approval',
            requestId,
            toolName,
            input: toolInput,
            title: context.title
          })
          this.setState(id, 'waiting')
          context.signal.addEventListener('abort', () => {
            if (!pending.delete(requestId)) return
            this.emit(id, { kind: 'approval_resolved', requestId })
            resolve({ behavior: 'deny', message: 'Cancelled before a decision was made.' })
            this.setState(id, pending.size > 0 ? 'waiting' : 'running')
          })
        })
    }

    const query = sdk.query({ prompt: input, options: sdkOptions })
    this.threads.set(id, {
      id,
      state: 'idle',
      query,
      input,
      pending,
      runningTasks: new Set(),
      stderrTail: ''
    })
    void this.pump(id, query)
    // The "/" menu needs the list before the first message. Claude Code answers
    // as soon as it has started, without a call to Claude.
    query
      .supportedCommands()
      .then((commands) => this.emitCommands(id, commands))
      .catch(() => {
        // A session that failed to start reports it through pump(). The thread
        // then has no menu, and typing a command by hand still works.
      })
    return id
  }

  send(threadId: string, text: string, images: ImageAttachment[] = []): void {
    const thread = this.mustGet(threadId)
    // The UI is not trusted to have checked what it sends.
    if (images.length > MAX_IMAGES) throw new Error(`At most ${MAX_IMAGES} images per message.`)
    for (const image of images) {
      if (!IMAGE_TYPES.includes(image.mediaType)) {
        throw new Error(`Images of type ${image.mediaType} cannot be sent.`)
      }
      if (image.base64.length > MAX_IMAGE_BASE64) throw new Error('An image is larger than 5 MB.')
    }
    const content =
      images.length === 0
        ? text
        : [
            ...images.map((image) => ({
              type: 'image' as const,
              source: { type: 'base64' as const, media_type: image.mediaType, data: image.base64 }
            })),
            ...(text ? [{ type: 'text' as const, text }] : [])
          ]
    thread.input.push({
      type: 'user',
      message: { role: 'user', content },
      parent_tool_use_id: null
    } as SDKUserMessage)
    this.setState(threadId, 'running')
  }

  async stopTask(threadId: string, taskId: string): Promise<void> {
    await this.mustGet(threadId).query.stopTask(taskId)
  }

  async interrupt(threadId: string): Promise<void> {
    await this.mustGet(threadId).query.interrupt()
  }

  async setPermissionMode(threadId: string, mode: PermissionModeName): Promise<void> {
    await this.mustGet(threadId).query.setPermissionMode(mode)
  }

  resolveApproval(threadId: string, requestId: string, allow: boolean): void {
    const thread = this.mustGet(threadId)
    const approval = thread.pending.get(requestId)
    if (!approval) return
    thread.pending.delete(requestId)
    approval.resolve(
      allow
        ? { behavior: 'allow', updatedInput: approval.input }
        : { behavior: 'deny', message: 'The user declined this action.' }
    )
    this.emit(threadId, { kind: 'approval_resolved', requestId })
    this.setState(threadId, thread.pending.size > 0 ? 'waiting' : 'running')
  }

  async listSessions(dir: string): Promise<SessionSummary[]> {
    const sdk = await loadSdk()
    const sessions = await sdk.listSessions({ dir, limit: 30 })
    return sessions.map((session) => ({
      sessionId: session.sessionId,
      title: session.customTitle ?? session.summary ?? session.firstPrompt ?? session.sessionId,
      lastModified: session.lastModified,
      cwd: session.cwd
    }))
  }

  /** Past messages of a session, read from Claude Code's own session file. */
  async history(dir: string, sessionId: string): Promise<SessionHistory> {
    const sdk = await loadSdk()
    const messages = await sdk.getSessionMessages(sessionId, { dir })
    const items: HistoryItem[] = []
    for (const entry of messages) {
      const fromSubagent = entry.parent_tool_use_id !== null
      const content = (entry.message as { content?: unknown } | null)?.content
      if (entry.type === 'user') {
        // Tool results are stored as user messages too: only typed text is kept.
        const text = typeof content === 'string' ? content : textBlocks(content).join('\n')
        const images = Array.isArray(content)
          ? (content as HistoryBlock[]).filter((block) => block.type === 'image').length
          : 0
        if (fromSubagent || (!text.trim() && images === 0)) continue
        // Claude Code records a click on Stop as a message from the user.
        if (text.startsWith('[Request interrupted by user')) {
          items.push({ kind: 'note', text: 'You stopped this turn.' })
        } else {
          items.push({ kind: 'user', text, images })
        }
      } else if (entry.type === 'assistant' && Array.isArray(content)) {
        for (const block of content as HistoryBlock[]) {
          if (block.type === 'text' && typeof block.text === 'string') {
            if (!fromSubagent) items.push({ kind: 'assistant', text: block.text })
          } else if (block.type === 'tool_use' && typeof block.name === 'string') {
            items.push({ kind: 'tool', name: block.name, input: block.input, fromSubagent })
          }
        }
      }
    }
    const omitted = Math.max(0, items.length - HISTORY_LIMIT)
    return { items: items.slice(-HISTORY_LIMIT), omitted }
  }

  closeAll(): void {
    for (const thread of this.threads.values()) {
      thread.input.close()
      thread.query.close()
    }
    this.threads.clear()
  }

  private emitCommands(threadId: string, commands: SlashCommand[]): void {
    if (!this.threads.has(threadId)) return
    this.emit(threadId, { kind: 'commands', commands: commands.map(commandInfo) })
  }

  private mustGet(threadId: string): Thread {
    const thread = this.threads.get(threadId)
    if (!thread) throw new Error(`Unknown thread ${threadId}`)
    return thread
  }

  private setState(threadId: string, state: ThreadState): void {
    const thread = this.threads.get(threadId)
    if (!thread || thread.state === state) return
    thread.state = state
    this.emit(threadId, { kind: 'state', state })
  }

  /**
   * The turn is over. If subagents or background commands still run, the thread
   * is not idle: it will start a new turn by itself when they finish.
   */
  private rest(threadId: string): void {
    const thread = this.threads.get(threadId)
    if (!thread) return
    this.setState(threadId, thread.runningTasks.size > 0 ? 'background' : 'idle')
  }

  /** The thread itself is producing output again, without a new message from the user. */
  private wake(threadId: string): void {
    const state = this.threads.get(threadId)?.state
    if (state === 'idle' || state === 'background') this.setState(threadId, 'running')
  }

  /** Subagents and background commands. Returns false for any other system message. */
  private handleTask(threadId: string, message: Extract<SDKMessage, { type: 'system' }>): boolean {
    const thread = this.threads.get(threadId)
    if (!thread) return false
    switch (message.subtype) {
      case 'task_started':
        thread.runningTasks.add(message.task_id)
        this.emit(threadId, {
          kind: 'task',
          patch: {
            id: message.task_id,
            toolUseId: message.tool_use_id,
            parentId: message.parent_task_id,
            kind: taskKind(message.task_type),
            title: message.description,
            agentType: message.subagent_type,
            status: 'running'
          }
        })
        return true
      case 'task_progress':
        this.emit(threadId, {
          kind: 'task',
          patch: {
            id: message.task_id,
            activity: message.summary ?? message.description,
            lastTool: message.last_tool_name,
            toolUses: message.usage.tool_uses,
            tokens: message.usage.total_tokens,
            durationMs: message.usage.duration_ms
          }
        })
        return true
      case 'task_notification':
        thread.runningTasks.delete(message.task_id)
        this.emit(threadId, {
          kind: 'task',
          patch: {
            id: message.task_id,
            status: message.status,
            summary: message.summary,
            toolUses: message.usage?.tool_uses,
            tokens: message.usage?.total_tokens,
            durationMs: message.usage?.duration_ms ?? message.duration_ms
          }
        })
        if (thread.state === 'background') this.rest(threadId)
        return true
      case 'task_updated':
        // The notification that follows carries the final status and the report.
        return true
      case 'background_tasks_changed':
        // Claude Code's own list of what still runs: it wins over our bookkeeping.
        thread.runningTasks = new Set(message.tasks.map((task) => task.task_id))
        if (thread.state === 'background') this.rest(threadId)
        return true
      default:
        return false
    }
  }

  /** Reads every SDK message of one thread and turns it into UI events. */
  private async pump(threadId: string, query: Query): Promise<void> {
    try {
      for await (const message of query) {
        this.handle(threadId, message)
      }
      this.setState(threadId, 'idle')
    } catch (error) {
      const thread = this.threads.get(threadId)
      const detail = thread?.stderrTail ? `\n${thread.stderrTail}` : ''
      const text = error instanceof Error ? error.message : String(error)
      this.emit(threadId, { kind: 'error', message: `${text}${detail}` })
      this.setState(threadId, 'error')
    }
  }

  private handle(threadId: string, message: SDKMessage): void {
    switch (message.type) {
      case 'system': {
        if (message.subtype === 'init') {
          this.emit(threadId, {
            kind: 'init',
            sessionId: message.session_id,
            model: message.model,
            cwd: message.cwd,
            permissionMode: message.permissionMode,
            claudeCodeVersion: message.claude_code_version,
            tools: message.tools.length,
            skills: message.skills,
            slashCommands: message.slash_commands,
            mcpServers: message.mcp_servers.map(({ name, status }) => ({ name, status }))
          })
        } else if (message.subtype === 'commands_changed') {
          // Skills found while working, for example in a subfolder: the new list replaces the old.
          this.emitCommands(threadId, message.commands)
        } else if (!this.handleTask(threadId, message)) {
          this.emit(threadId, { kind: 'raw', type: 'system', subtype: message.subtype })
        }
        return
      }
      case 'stream_event': {
        const event = message.event
        if (message.parent_tool_use_id === null) this.wake(threadId)
        if (
          message.parent_tool_use_id === null &&
          event.type === 'content_block_delta' &&
          event.delta.type === 'text_delta'
        ) {
          this.emit(threadId, { kind: 'delta', text: event.delta.text })
        }
        return
      }
      case 'assistant': {
        if (message.parent_tool_use_id === null) this.wake(threadId)
        const blocks: AssistantBlock[] = []
        for (const block of message.message.content) {
          if (block.type === 'text') blocks.push({ type: 'text', text: block.text })
          else if (block.type === 'tool_use')
            blocks.push({ type: 'tool_use', name: block.name, input: block.input })
        }
        this.emit(threadId, {
          kind: 'assistant',
          blocks,
          fromSubagent: message.parent_tool_use_id !== null,
          parentToolUseId: message.parent_tool_use_id
        })
        return
      }
      case 'result': {
        this.emit(threadId, {
          kind: 'result',
          subtype: message.subtype,
          isError: message.is_error,
          durationMs: message.duration_ms,
          text: message.subtype === 'success' ? message.result : ''
        })
        this.rest(threadId)
        return
      }
      default: {
        const subtype = 'subtype' in message ? String(message.subtype) : undefined
        this.emit(threadId, { kind: 'raw', type: message.type, subtype })
      }
    }
  }
}
