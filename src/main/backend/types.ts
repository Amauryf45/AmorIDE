import type {
  ApprovalDecision,
  ImageAttachment,
  ModelOption,
  PermissionModeName,
  SessionHistory,
  SessionSummary,
  StartThreadOptions,
  ThreadEvent
} from '../../shared/types'

/** Where the window is told what happens in a thread. */
export type ThreadEventSink = (threadId: string, event: ThreadEvent) => void

/**
 * Things a backend reports that the window never sees. They exist so the
 * state of a thread can be worked out in one place (state.ts).
 */
export type BackendFact =
  /** A message from the user was queued. */
  | { kind: 'sent' }
  /** The thread itself is producing output that is not shown, such as thinking. */
  | { kind: 'activity' }
  /** The backend's own full list of subagents and background commands still running. */
  | { kind: 'tasks_running'; ids: string[] }
  /** The backend ended the thread without an error. */
  | { kind: 'closed' }
  /** The thread was busy when the app was last closed. */
  | { kind: 'restored' }
  /** A thread kept from an earlier run was started again. */
  | { kind: 'reopened' }

/** What a backend reports. It never reports a state: state.ts works that out. */
export type BackendEvent = Exclude<ThreadEvent, { kind: 'state' }> | BackendFact

/** Where a backend sends everything that happens in a thread. */
export type BackendEventSink = (threadId: string, event: BackendEvent) => void

/**
 * Everything the app can do with Claude threads. The rest of the app depends
 * on this and never on how threads are run. A backend reports what happens to
 * the sink it was given, and leaves the thread's state to state.ts.
 *
 * Two implementations: the Claude Agent SDK (sdk.ts), and a fake that replays
 * scripted threads (fake.ts) so tests never call Claude. A third one, the real
 * Claude CLI in a terminal, is the fallback named in the plan.
 */
export interface ThreadBackend {
  /**
   * Starts a thread, or continues a past session when `resume` is given.
   * Returns the thread id: `threadId` when one is given, a new one otherwise.
   */
  start(options: StartThreadOptions, threadId?: string): Promise<string>
  /** Queues a message. It is handled after any turn already running. */
  send(threadId: string, text: string, images?: ImageAttachment[]): void
  /** Stops the turn that is running. */
  interrupt(threadId: string): Promise<void>
  /** Stops one subagent or background command of the thread. */
  stopTask(threadId: string, taskId: string): Promise<void>
  setPermissionMode(threadId: string, mode: PermissionModeName): Promise<void>
  /** The models Claude Code offers, asked of an open thread. */
  models(threadId: string): Promise<ModelOption[]>
  /** Switches the model from the next turn on. Undefined: back to the one from the settings. */
  setModel(threadId: string, model: string | undefined): Promise<void>
  /** Answers an approval the thread is waiting on. Unknown or already answered: nothing happens. */
  resolveApproval(threadId: string, requestId: string, decision: ApprovalDecision): void
  /** Past sessions of a folder, most recent first. */
  listSessions(dir: string): Promise<SessionSummary[]>
  /**
   * Sessions of every folder that were made by hand in VS Code or a terminal,
   * most recent first. Sessions made by programs, this app included, are left out.
   */
  listOutsideSessions(): Promise<SessionSummary[]>
  /** One session, or undefined when it is not found. `dir` is where to look first. */
  sessionInfo(sessionId: string, dir?: string): Promise<SessionSummary | undefined>
  /**
   * One page of a session's past messages: the last ones, or with `before`
   * the ones that come just before that position. See pageOf in history.ts.
   */
  history(dir: string, sessionId: string, before?: number): Promise<SessionHistory>
  /** Ends one thread. Its conversation stays wherever the backend keeps it. */
  close(threadId: string): void
  /** Ends every thread. Called when the app quits. */
  closeAll(): void
}
