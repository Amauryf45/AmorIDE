// Threads as the window sees them: a list that survives a restart.
//
// Puts three things together: the backend that runs threads, the tracker that
// works out their state, and the store that remembers them. A thread known to
// the store but not started in this run is "asleep": it is listed, and its
// backend process starts only when it is opened.

import { randomUUID } from 'node:crypto'
import type {
  ApprovalDecision,
  ImageAttachment,
  NewThreadRequest,
  OpenedThread,
  PermissionModeName,
  SessionHistory,
  SessionSummary,
  ThreadEvent,
  ThreadState,
  ThreadSummary
} from '../shared/types'
import { StateTracker } from './backend/state'
import type { BackendEventSink, ThreadBackend, ThreadEventSink } from './backend/types'
import type { Store } from './store'

/** States that mean the thread was in the middle of something. */
const BUSY: readonly ThreadState[] = ['running', 'waiting', 'background', 'interrupted']

export interface ThreadServiceOptions {
  store: Store
  createBackend: (sink: BackendEventSink) => ThreadBackend
  toWindow: ThreadEventSink
  /** See StateTracker. */
  idleHoldMs?: number
}

export class ThreadService {
  private readonly store: Store
  private readonly backend: ThreadBackend
  private readonly tracker: StateTracker
  /** Threads whose backend was started in this run. */
  private awake = new Set<string>()
  /** Threads being opened, so that two clicks start one process. */
  private opening = new Map<string, Promise<void>>()
  private closing = false

  constructor(options: ThreadServiceOptions) {
    this.store = options.store
    this.tracker = new StateTracker(
      (threadId, event) => {
        this.remember(threadId, event)
        options.toWindow(threadId, event)
      },
      { idleHoldMs: options.idleHoldMs }
    )
    this.backend = options.createBackend(this.tracker.sink)
    // A thread that was busy when the app last closed did not finish its turn.
    for (const thread of this.store.threads()) {
      if (BUSY.includes(thread.lastState)) this.tracker.sink(thread.id, { kind: 'restored' })
    }
  }

  /** Writes down what a restart must not lose. Never message text. */
  private remember(threadId: string, event: ThreadEvent): void {
    if (this.closing) return
    if (event.kind === 'init') this.store.setSession(threadId, event.sessionId)
    else if (event.kind === 'state') this.store.setLastState(threadId, event.state)
  }

  list(): ThreadSummary[] {
    return this.store.threads().map((thread) => ({
      id: thread.id,
      workspaceId: thread.workspaceId,
      title: thread.title,
      cwd: thread.cwd,
      state: this.tracker.stateOf(thread.id),
      awake: this.awake.has(thread.id),
      taskId: thread.taskId,
      taskNoteFor: thread.taskNoteFor,
      lastActivity: thread.updatedAt
    }))
  }

  /** Starts a thread in a workspace. It stays in that workspace for good. */
  async create(request: NewThreadRequest): Promise<string> {
    const { workspaceId, taskId, ...options } = request
    const id = randomUUID()
    this.store.addThread({
      id,
      workspaceId,
      title: options.title,
      cwd: options.cwd,
      sessionId: options.resume,
      taskId
    })
    try {
      await this.backend.start(options, id)
    } catch (error) {
      this.store.removeThread(id)
      throw error
    }
    this.awake.add(id)
    return id
  }

  /**
   * Starts the backend of a thread that is asleep, and returns its past
   * messages. Sends nothing to Claude.
   */
  async open(threadId: string): Promise<OpenedThread> {
    const thread = this.store.thread(threadId)
    if (!thread) throw new Error('This thread is no longer in the list.')
    if (!this.awake.has(threadId)) {
      let opening = this.opening.get(threadId)
      if (!opening) {
        opening = this.backend
          .start(
            { cwd: thread.cwd, title: thread.title, resume: thread.sessionId ?? undefined },
            threadId
          )
          .then(() => {
            this.awake.add(threadId)
            this.tracker.sink(threadId, { kind: 'reopened' })
          })
          .finally(() => this.opening.delete(threadId))
        this.opening.set(threadId, opening)
      }
      await opening
    }
    if (!thread.sessionId) return { history: null }
    try {
      return { history: await this.backend.history(thread.cwd, thread.sessionId) }
    } catch (error) {
      // The thread is open and Claude Code still has the conversation: only showing it failed.
      return { history: null, historyError: error instanceof Error ? error.message : String(error) }
    }
  }

  /** Removes the thread from the list and ends its backend. The conversation is kept by Claude Code. */
  close(threadId: string): void {
    if (this.awake.delete(threadId)) this.backend.close(threadId)
    this.tracker.forget(threadId)
    this.store.removeThread(threadId)
  }

  /** Gives a thread another name. Works on a thread that is asleep. */
  rename(threadId: string, title: string): void {
    if (!this.store.thread(threadId)) throw new Error('This thread is no longer in the list.')
    this.store.setTitle(threadId, title)
  }

  /** Links a thread to a task, or removes the link with null. Works on a thread that is asleep. */
  link(threadId: string, taskId: string | null): void {
    if (!this.store.thread(threadId)) throw new Error('This thread is no longer in the list.')
    this.store.linkTask(threadId, taskId?.trim() || null)
  }

  /** Remembers that I answered, yes or no, whether Claude is told about this task. */
  taskNoteAnswered(threadId: string, taskId: string): void {
    if (!this.store.thread(threadId)) throw new Error('This thread is no longer in the list.')
    this.store.setTaskNoteFor(threadId, taskId)
  }

  send(threadId: string, text: string, images: ImageAttachment[]): void {
    this.backend.send(this.mustBeAwake(threadId), text, images)
  }

  interrupt(threadId: string): Promise<void> {
    return this.backend.interrupt(this.mustBeAwake(threadId))
  }

  stopTask(threadId: string, taskId: string): Promise<void> {
    return this.backend.stopTask(this.mustBeAwake(threadId), taskId)
  }

  setPermissionMode(threadId: string, mode: PermissionModeName): Promise<void> {
    return this.backend.setPermissionMode(this.mustBeAwake(threadId), mode)
  }

  resolveApproval(threadId: string, requestId: string, decision: ApprovalDecision): void {
    this.backend.resolveApproval(this.mustBeAwake(threadId), requestId, decision)
  }

  listSessions(dir: string): Promise<SessionSummary[]> {
    return this.backend.listSessions(dir)
  }

  history(dir: string, sessionId: string): Promise<SessionHistory> {
    return this.backend.history(dir, sessionId)
  }

  /**
   * Called when the app quits. The state each thread is in right now is what
   * the next run must see, so it is written before the backends are ended:
   * ending them makes every thread look idle.
   */
  closeAll(): void {
    if (this.closing) return
    for (const threadId of this.awake) {
      this.store.setLastState(threadId, this.tracker.stateOf(threadId))
    }
    this.closing = true
    this.tracker.stop()
    this.backend.closeAll()
    this.awake.clear()
  }

  private mustBeAwake(threadId: string): string {
    if (!this.awake.has(threadId)) throw new Error('Open this thread before using it.')
    return threadId
  }
}
