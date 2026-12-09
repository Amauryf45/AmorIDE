// Types shared by the main process, the preload bridge and the UI.
// Everything here must be plain data: it crosses the process boundary.

/**
 * 'background' means the turn is over but subagents or background commands of
 * the thread are still running. The thread starts a new turn by itself when
 * they finish.
 * 'interrupted' means the app was closed while the thread was busy.
 */
export type ThreadState = 'idle' | 'running' | 'waiting' | 'background' | 'interrupted' | 'error'

export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

/** An image the user pasted into a message. */
export interface ImageAttachment {
  mediaType: ImageMediaType
  base64: string
}

export type TaskKind = 'agent' | 'shell' | 'other'
export type TaskStatus = 'running' | 'completed' | 'failed' | 'stopped'

/**
 * A change to one subagent or background command of a thread.
 * Fields left out are unchanged.
 */
export interface TaskPatch {
  id: string
  /** The tool call that started it. Messages written by a subagent carry the same id. */
  toolUseId?: string
  /** The subagent that started it, when it was not the thread itself. */
  parentId?: string
  kind?: TaskKind
  title?: string
  agentType?: string
  status?: TaskStatus
  /** What it is doing right now, in Claude Code's own words. */
  activity?: string
  lastTool?: string
  toolUses?: number
  tokens?: number
  durationMs?: number
  /** Its final report. */
  summary?: string
}

/** One row of the "/" menu: a skill or a command the session can run. */
export interface SlashCommandInfo {
  /** Without the leading slash. */
  name: string
  description: string
  /** What to type after the name, for example "<file>". Empty when nothing is expected. */
  argumentHint: string
  aliases: string[]
  /** True for Claude Code's own commands, false for skills and custom commands. */
  builtin: boolean
}

export type PermissionModeName =
  'default' | 'acceptEdits' | 'bypassPermissions' | 'plan' | 'dontAsk' | 'auto'

export interface StartThreadOptions {
  cwd: string
  /** The name shown in the thread list. */
  title: string
  /** Session id of an existing Claude Code session to continue. */
  resume?: string
  /** Left out: Claude Code picks the mode from the user's settings. */
  permissionMode?: PermissionModeName
}

export type AssistantBlock =
  { type: 'text'; text: string } | { type: 'tool_use'; name: string; input: unknown }

export type ThreadEvent =
  | { kind: 'state'; state: ThreadState }
  | {
      kind: 'init'
      sessionId: string
      model: string
      cwd: string
      permissionMode: string
      claudeCodeVersion: string
      tools: number
      skills: string[]
      slashCommands: string[]
      mcpServers: { name: string; status: string }[]
    }
  | { kind: 'delta'; text: string }
  | {
      kind: 'assistant'
      blocks: AssistantBlock[]
      fromSubagent: boolean
      /** For a subagent's message: the tool call that started that subagent. */
      parentToolUseId: string | null
    }
  | { kind: 'task'; patch: TaskPatch }
  /** The full list behind the "/" menu. A later one replaces the earlier one. */
  | { kind: 'commands'; commands: SlashCommandInfo[] }
  | { kind: 'approval'; requestId: string; toolName: string; input: unknown; title?: string }
  | { kind: 'approval_resolved'; requestId: string }
  | {
      kind: 'result'
      subtype: string
      isError: boolean
      durationMs: number
      text: string
    }
  | { kind: 'error'; message: string }
  /** Any SDK message the spike does not render yet. Kept to see what comes through. */
  | { kind: 'raw'; type: string; subtype?: string }

/** One thread of the list, as the app knows it without its messages. */
export interface ThreadSummary {
  id: string
  title: string
  cwd: string
  state: ThreadState
  /** False for a thread kept from an earlier run and not opened yet in this one. */
  awake: boolean
}

/** What comes back from opening a thread kept from an earlier run. */
export interface OpenedThread {
  /** Its past messages. Null when it never had a turn, or when they could not be read. */
  history: SessionHistory | null
  /** Why the past messages could not be read. The thread itself is open. */
  historyError?: string
}

export interface ThreadEventEnvelope {
  threadId: string
  event: ThreadEvent
}

export interface SessionSummary {
  sessionId: string
  title: string
  lastModified: number
  cwd?: string
}

/** One past message of a session, already reduced to what the UI shows. */
export type HistoryItem =
  | { kind: 'user'; text: string; images: number }
  | { kind: 'assistant'; text: string }
  | { kind: 'tool'; name: string; input: unknown; fromSubagent: boolean }
  | { kind: 'note'; text: string }

export interface SessionHistory {
  items: HistoryItem[]
  /** How many older items were left out because the session is long. */
  omitted: number
}

export interface SmokeRun {
  cwd: string
  prompt: string
}

export interface SmokeReport {
  ok: boolean
  deltas: number
  streamedText: string
  resultText: string
  domText: string
  rawTypes: Record<string, number>
}

/** The only functions the UI can call. Implemented in the preload script. */
export interface AmorApi {
  homeDir(): Promise<string>
  pickFolder(): Promise<string | null>
  /** Every thread the app remembers, including those from earlier runs. */
  listThreads(): Promise<ThreadSummary[]>
  startThread(options: StartThreadOptions): Promise<string>
  /**
   * Starts a thread kept from an earlier run and returns its past messages.
   * Sends nothing to Claude.
   */
  openThread(threadId: string): Promise<OpenedThread>
  /** Removes a thread from the list. Its conversation stays in Claude Code's history. */
  closeThread(threadId: string): Promise<void>
  send(threadId: string, text: string, images?: ImageAttachment[]): Promise<void>
  interrupt(threadId: string): Promise<void>
  stopTask(threadId: string, taskId: string): Promise<void>
  setPermissionMode(threadId: string, mode: PermissionModeName): Promise<void>
  resolveApproval(threadId: string, requestId: string, allow: boolean): Promise<void>
  listSessions(dir: string): Promise<SessionSummary[]>
  sessionHistory(dir: string, sessionId: string): Promise<SessionHistory>
  onThreadEvent(listener: (envelope: ThreadEventEnvelope) => void): () => void
  onSmokeRun(listener: (run: SmokeRun) => void): void
  smokeReport(report: SmokeReport): void
}
