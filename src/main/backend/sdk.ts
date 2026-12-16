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
  ApprovalDecision,
  AssistantBlock,
  HistoryItem,
  ImageAttachment,
  ModelOption,
  PermissionModeName,
  SessionHistory,
  SessionSummary,
  SlashCommandInfo,
  StartThreadOptions,
  TaskKind
} from '../../shared/types'
import { loginPathReady } from '../shell-path'
import { pageOf } from './history'
import type { BackendEventSink, ThreadBackend } from './types'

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
  query: Query
  input: InputQueue
  pending: Map<string, PendingApproval>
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
  // A Claude Code started through the SDK has no todo list tools unless asked
  // for; the thread window shows that list (task 2.11). Checked on 2026-12-15:
  // with these on, Claude keeps its list with TaskCreate and TaskUpdate.
  env.CLAUDE_CODE_ENABLE_TASKS ??= 'true'
  env.CLAUDE_CODE_ENABLE_TODO_TOOLS ??= 'true'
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

/** A session as the app lists it, from what the SDK says about it. */
function toSummary(session: {
  sessionId: string
  summary: string
  lastModified: number
  customTitle?: string
  firstPrompt?: string
  cwd?: string
}): SessionSummary {
  return {
    sessionId: session.sessionId,
    title: session.customTitle ?? session.summary ?? session.firstPrompt ?? session.sessionId,
    lastModified: session.lastModified,
    cwd: session.cwd
  }
}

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

/** Threads run by Claude Code, through the Claude Agent SDK. One subprocess per thread. */
export class SdkBackend implements ThreadBackend {
  private threads = new Map<string, Thread>()

  constructor(private readonly emit: BackendEventSink) {}

  async start(options: StartThreadOptions, threadId?: string): Promise<string> {
    // My shell's PATH first: an app opened from the Dock has only the system's.
    await loginPathReady()
    const sdk = await loadSdk()
    const id = threadId ?? randomUUID()
    const input = new InputQueue()
    const pending = new Map<string, PendingApproval>()

    const sdkOptions: Options = {
      cwd: options.cwd,
      resume: options.resume,
      permissionMode: options.permissionMode,
      model: options.model,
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
          context.signal.addEventListener('abort', () => {
            if (!pending.delete(requestId)) return
            this.emit(id, { kind: 'approval_resolved', requestId })
            resolve({ behavior: 'deny', message: 'Cancelled before a decision was made.' })
          })
        })
    }

    const query = sdk.query({ prompt: input, options: sdkOptions })
    this.threads.set(id, {
      id,
      query,
      input,
      pending,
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
    this.emit(threadId, { kind: 'sent' })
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

  async models(threadId: string): Promise<ModelOption[]> {
    const models = await this.mustGet(threadId).query.supportedModels()
    return models.map((m) => ({ value: m.value, label: m.displayName, description: m.description }))
  }

  async setModel(threadId: string, model: string | undefined): Promise<void> {
    await this.mustGet(threadId).query.setModel(model)
  }

  resolveApproval(threadId: string, requestId: string, decision: ApprovalDecision): void {
    const thread = this.mustGet(threadId)
    const approval = thread.pending.get(requestId)
    if (!approval) return
    thread.pending.delete(requestId)
    approval.resolve(
      decision.allow
        ? {
            behavior: 'allow',
            // Answers to a question from Claude travel back inside the tool's own input.
            updatedInput: decision.answers
              ? { ...approval.input, answers: decision.answers }
              : approval.input,
            // For a plan: the mode to go on in, for this session only.
            updatedPermissions: decision.mode
              ? [{ type: 'setMode', mode: decision.mode, destination: 'session' }]
              : undefined
          }
        : { behavior: 'deny', message: decision.message ?? 'The user declined this action.' }
    )
    this.emit(threadId, { kind: 'approval_resolved', requestId })
  }

  async listSessions(dir: string): Promise<SessionSummary[]> {
    const sdk = await loadSdk()
    const sessions = await sdk.listSessions({ dir, limit: 30 })
    return sessions.map(toSummary)
  }

  async listOutsideSessions(): Promise<SessionSummary[]> {
    const sdk = await loadSdk()
    // What Claude Code's own "/resume" lists: sessions started by a person.
    // Those started through the SDK, this app's included, are left out.
    const sessions = await sdk.listSessions({ includeProgrammatic: false })
    return sessions.map(toSummary)
  }

  async sessionInfo(sessionId: string, dir?: string): Promise<SessionSummary | undefined> {
    const sdk = await loadSdk()
    // A session can live under another folder than the one asked for, a git worktree for example.
    const found =
      (dir ? await sdk.getSessionInfo(sessionId, { dir }) : undefined) ??
      (await sdk.getSessionInfo(sessionId))
    return found ? toSummary(found) : undefined
  }

  /** Past messages of a session, read from Claude Code's own session file. */
  async history(dir: string, sessionId: string, before?: number): Promise<SessionHistory> {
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
    return pageOf(items, before)
  }

  close(threadId: string): void {
    const thread = this.threads.get(threadId)
    if (!thread) return
    // Removed first, so that what the ending process still says is dropped.
    this.threads.delete(threadId)
    thread.input.close()
    thread.query.close()
  }

  closeAll(): void {
    for (const threadId of [...this.threads.keys()]) this.close(threadId)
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

  /** Subagents and background commands. Returns false for any other system message. */
  private handleTask(threadId: string, message: Extract<SDKMessage, { type: 'system' }>): boolean {
    if (!this.threads.has(threadId)) return false
    switch (message.subtype) {
      case 'task_started':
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
        return true
      case 'task_updated':
        // The notification that follows carries the final status and the report.
        return true
      case 'background_tasks_changed':
        // Claude Code's own list of what still runs.
        this.emit(threadId, {
          kind: 'tasks_running',
          ids: message.tasks.map((task) => task.task_id)
        })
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
      if (this.threads.has(threadId)) this.emit(threadId, { kind: 'closed' })
    } catch (error) {
      const thread = this.threads.get(threadId)
      // A thread that was closed on purpose has nothing to report.
      if (!thread) return
      const detail = thread?.stderrTail ? `\n${thread.stderrTail}` : ''
      const text = error instanceof Error ? error.message : String(error)
      this.emit(threadId, { kind: 'error', message: `${text}${detail}` })
    }
  }

  private handle(threadId: string, message: SDKMessage): void {
    if (!this.threads.has(threadId)) return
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
        } else if (message.subtype === 'status' && message.permissionMode) {
          // Claude Code changed the mode by itself, for example after a plan was approved.
          this.emit(threadId, { kind: 'mode', mode: message.permissionMode })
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
        // What a subagent streams says nothing about the thread's own turn.
        if (message.parent_tool_use_id !== null) return
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
          this.emit(threadId, { kind: 'delta', text: event.delta.text })
        } else {
          // Thinking, or a tool call being written: nothing to show, but the thread is working.
          this.emit(threadId, { kind: 'activity' })
        }
        return
      }
      case 'assistant': {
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
        return
      }
      default: {
        const subtype = 'subtype' in message ? String(message.subtype) : undefined
        this.emit(threadId, { kind: 'raw', type: message.type, subtype })
      }
    }
  }
}
