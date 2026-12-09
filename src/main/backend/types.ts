import type {
  ImageAttachment,
  PermissionModeName,
  SessionHistory,
  SessionSummary,
  StartThreadOptions,
  ThreadEvent
} from '../../shared/types'

/** Where a backend sends everything that happens in a thread. */
export type ThreadEventSink = (threadId: string, event: ThreadEvent) => void

/**
 * Everything the app can do with Claude threads. The rest of the app depends
 * on this and never on how threads are run.
 *
 * Two implementations: the Claude Agent SDK (sdk.ts), and a fake that replays
 * scripted threads (fake.ts) so tests never call Claude. A third one, the real
 * Claude CLI in a terminal, is the fallback named in the plan.
 */
export interface ThreadBackend {
  /** Starts a thread, or continues a past session when `resume` is given. Returns the thread id. */
  start(options: StartThreadOptions): Promise<string>
  /** Queues a message. It is handled after any turn already running. */
  send(threadId: string, text: string, images?: ImageAttachment[]): void
  /** Stops the turn that is running. */
  interrupt(threadId: string): Promise<void>
  /** Stops one subagent or background command of the thread. */
  stopTask(threadId: string, taskId: string): Promise<void>
  setPermissionMode(threadId: string, mode: PermissionModeName): Promise<void>
  /** Answers an approval the thread is waiting on. Unknown or already answered: nothing happens. */
  resolveApproval(threadId: string, requestId: string, allow: boolean): void
  /** Past sessions of a folder, most recent first. */
  listSessions(dir: string): Promise<SessionSummary[]>
  history(dir: string, sessionId: string): Promise<SessionHistory>
  /** Ends every thread. Called when the app quits. */
  closeAll(): void
}
