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
  ImportSessionRequest,
  ModelOption,
  NewThreadRequest,
  OpenedThread,
  PermissionModeName,
  SessionHistory,
  SessionSummary,
  ThreadEvent,
  ThreadState,
  ThreadSummary,
  UnsortedSessions
} from '../shared/types'
import { StateTracker } from './backend/state'
import type { BackendEventSink, ThreadBackend, ThreadEventSink } from './backend/types'
import type { Store, StoredThread } from './store'

const MODE_NAMES: readonly string[] = [
  'default',
  'acceptEdits',
  'bypassPermissions',
  'plan',
  'dontAsk',
  'auto'
]
const isMode = (mode: string): mode is PermissionModeName => MODE_NAMES.includes(mode)

/** States that mean the thread was in the middle of something. */
const BUSY: readonly ThreadState[] = ['running', 'waiting', 'background', 'interrupted']

/** A session that changed less than this long ago may still be in use where it was changed. */
export const RECENT_MS = 10 * 60_000
/** Claude Code can still write to a session a little after this app saw its turn end. */
const OWN_WRITE_MS = 30_000

export interface ThreadServiceOptions {
  store: Store
  createBackend: (sink: BackendEventSink) => ThreadBackend
  toWindow: ThreadEventSink
  /** See StateTracker. */
  idleHoldMs?: number
  /** The clock, for tests. */
  now?: () => number
  /** Called when a thread needs me, or a turn of it ended: the app may tell me with a notification. */
  onAttention?: (threadId: string, why: Attention) => void
}

/** Why a thread wants a look: it asks me something, it answered, or its turn ended early. */
export type Attention = 'needs-you' | 'answered' | 'stopped'

export class ThreadService {
  private readonly store: Store
  private readonly backend: ThreadBackend
  private readonly tracker: StateTracker
  /** Threads whose backend was started in this run. */
  private awake = new Set<string>()
  /** Threads being opened, so that two clicks start one process. */
  private opening = new Map<string, Promise<void>>()
  private closing = false
  private readonly now: () => number
  private readonly onAttention: (threadId: string, why: Attention) => void
  /** Threads I stopped myself: the end of that turn is no news. */
  private stoppedByMe = new Set<string>()

  constructor(options: ThreadServiceOptions) {
    this.store = options.store
    this.now = options.now ?? Date.now
    this.onAttention = options.onAttention ?? (() => undefined)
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
    // The mode it is in now, however it changed (a choice, or leaving plan mode): it opens again in it.
    else if (event.kind === 'mode' && isMode(event.mode))
      this.store.setPermissionMode(threadId, event.mode)
    if (event.kind === 'state' && event.state === 'waiting') this.onAttention(threadId, 'needs-you')
    if (event.kind === 'result' && !this.stoppedByMe.delete(threadId)) {
      // Kept until the thread is opened: the window says so with markSeen.
      this.store.setUnread(threadId, true)
      this.onAttention(threadId, event.isError ? 'stopped' : 'answered')
    }
    // A thread started in this run that changes state or ends a turn: this app
    // is the one using its session. What it writes is not a change from outside.
    if (event.kind === 'state' || event.kind === 'result') this.sessionInUse(threadId)
  }

  /** Notes that this app is using the session of a thread it started in this run. */
  private sessionInUse(threadId: string): void {
    if (!this.awake.has(threadId)) return
    const sessionId = this.store.thread(threadId)?.sessionId
    if (sessionId) this.store.setSessionSeen(sessionId)
  }

  private summary(thread: StoredThread): ThreadSummary {
    return {
      id: thread.id,
      workspaceId: thread.workspaceId,
      title: thread.title,
      cwd: thread.cwd,
      state: this.tracker.stateOf(thread.id),
      awake: this.awake.has(thread.id),
      taskId: thread.taskId,
      stepId: thread.stepId,
      taskNoteFor: thread.taskNoteFor,
      lastActivity: thread.updatedAt,
      permissionMode: thread.permissionMode,
      model: thread.model,
      unread: thread.unread
    }
  }

  list(): ThreadSummary[] {
    return this.store.threads().map((thread) => this.summary(thread))
  }

  /** Starts a thread in a workspace. It stays in that workspace for good. */
  async create(request: NewThreadRequest): Promise<string> {
    const { workspaceId, taskId, stepId, ...asked } = request
    // A new thread starts in the mode I last chose, unless the request says otherwise.
    const options = {
      ...asked,
      permissionMode: asked.permissionMode ?? this.store.defaultMode() ?? undefined
    }
    const id = randomUUID()
    this.store.addThread({
      id,
      workspaceId,
      title: options.title,
      cwd: options.cwd,
      sessionId: options.resume,
      taskId,
      stepId
    })
    try {
      await this.backend.start(options, id)
    } catch (error) {
      this.store.removeThread(id)
      throw error
    }
    if (options.permissionMode) this.store.setPermissionMode(id, options.permissionMode)
    this.awake.add(id)
    return id
  }

  /**
   * When the thread's session changed a moment ago and not through this app:
   * the time of that change. It may still be open in VS Code or a terminal, and
   * a session used in two places at once can mix its messages.
   */
  private async changedOutside(thread: StoredThread): Promise<number | undefined> {
    if (!thread.sessionId) return undefined
    let changed: number
    try {
      const info = await this.backend.sessionInfo(thread.sessionId, thread.cwd)
      if (!info) return undefined
      changed = info.lastModified
    } catch {
      // Not knowing is not a reason to stand in the way.
      return undefined
    }
    const ours = changed <= (this.store.sessionSeen(thread.sessionId) ?? 0) + OWN_WRITE_MS
    return !ours && this.now() - changed < RECENT_MS ? changed : undefined
  }

  /**
   * Starts the backend of a thread that is asleep, and returns its past
   * messages. Sends nothing to Claude. A thread whose session changed a moment
   * ago outside the app is not started unless `anyway` is true.
   */
  async open(threadId: string, anyway = false): Promise<OpenedThread> {
    const thread = this.store.thread(threadId)
    if (!thread) throw new Error('This thread is no longer in the list.')
    if (!anyway && !this.awake.has(threadId) && !this.opening.has(threadId)) {
      const changedOutside = await this.changedOutside(thread)
      if (changedOutside !== undefined) return { history: null, changedOutside }
    }
    if (!this.awake.has(threadId)) {
      let opening = this.opening.get(threadId)
      if (!opening) {
        opening = this.backend
          .start(
            {
              cwd: thread.cwd,
              title: thread.title,
              resume: thread.sessionId ?? undefined,
              // It opens again in the mode it was last in, on the model I chose.
              permissionMode: thread.permissionMode ?? undefined,
              model: thread.model ?? undefined
            },
            threadId
          )
          .then(() => {
            this.awake.add(threadId)
            // From here on this app has the session open, whoever changed it last.
            this.sessionInUse(threadId)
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

  /** The page of a thread's past messages that comes before position `before`. */
  earlierHistory(threadId: string, before: number): Promise<SessionHistory> {
    const thread = this.store.thread(threadId)
    if (!thread) throw new Error('This thread is no longer in the list.')
    if (!thread.sessionId) throw new Error('This thread has no earlier messages.')
    return this.backend.history(thread.cwd, thread.sessionId, before)
  }

  /** Removes the thread from the list and ends its backend. The conversation is kept by Claude Code. */
  close(threadId: string): void {
    const thread = this.store.thread(threadId)
    this.sessionInUse(threadId)
    if (this.awake.delete(threadId)) this.backend.close(threadId)
    this.tracker.forget(threadId)
    this.store.removeThread(threadId)
    // It was sorted once: closing it must not send its session back to the unsorted list.
    if (thread?.sessionId) this.store.hideSessions([thread.sessionId])
  }

  /**
   * The sessions made in VS Code or a terminal that are in no workspace yet.
   * Left out: those that are threads already, those I hid, and those that do
   * not say which folder they worked in, since they cannot be continued.
   */
  async unsorted(): Promise<UnsortedSessions> {
    const threads = this.store.threads()
    const hidden = this.store.hiddenSessions()
    const outside = (await this.backend.listOutsideSessions()).filter(
      (session) => session.cwd && !threads.some((thread) => thread.sessionId === session.sessionId)
    )
    return {
      sessions: outside.filter((session) => !hidden.has(session.sessionId)),
      hidden: outside.filter((session) => hidden.has(session.sessionId)).length
    }
  }

  /**
   * Makes a thread of a past session, in a workspace. Nothing is started and
   * nothing is sent: the thread is asleep and opens when it is selected. A
   * session that is a thread already comes back as that thread.
   */
  async importSession(request: ImportSessionRequest): Promise<ThreadSummary> {
    const already = this.store.threads().find((thread) => thread.sessionId === request.sessionId)
    if (already) return this.summary(already)
    const session = await this.backend.sessionInfo(request.sessionId, request.dir)
    if (!session) throw new Error('This session was not found. It may have been deleted.')
    const cwd = session.cwd ?? request.dir
    if (!cwd) throw new Error('This session does not say which folder it worked in.')
    const thread = this.store.addThread({
      id: randomUUID(),
      workspaceId: request.workspaceId,
      title: session.title.replace(/\s+/g, ' ').trim().slice(0, 200) || 'Past session',
      cwd,
      sessionId: session.sessionId,
      taskId: request.taskId,
      lastActivity: session.lastModified
    })
    return this.summary(thread)
  }

  /** Takes sessions off the unsorted list without making threads of them. */
  hideSessions(sessionIds: string[]): Promise<UnsortedSessions> {
    this.store.hideSessions(sessionIds)
    return this.unsorted()
  }

  unhideSessions(): Promise<UnsortedSessions> {
    this.store.unhideSessions()
    return this.unsorted()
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

  /** Links a thread to a step of its task, or to no step with null. Works on a thread that is asleep. */
  linkStep(threadId: string, stepId: string | null): void {
    if (!this.store.thread(threadId)) throw new Error('This thread is no longer in the list.')
    this.store.linkStep(threadId, stepId)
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
    const awake = this.mustBeAwake(threadId)
    // Only a turn that runs ends because of this; otherwise the next real answer would be missed.
    if (['running', 'waiting', 'background'].includes(this.tracker.stateOf(threadId)))
      this.stoppedByMe.add(threadId)
    return this.backend.interrupt(awake)
  }

  /** I opened the thread, or its answer came while it was open: nothing left unread. */
  markSeen(threadId: string): void {
    this.store.setUnread(threadId, false)
  }

  stopTask(threadId: string, taskId: string): Promise<void> {
    return this.backend.stopTask(this.mustBeAwake(threadId), taskId)
  }

  /** Claude Code's list of models: the same for every thread, so asked once. */
  private modelList: Promise<ModelOption[]> | undefined

  models(threadId: string): Promise<ModelOption[]> {
    if (!this.modelList) {
      this.modelList = this.backend.models(this.mustBeAwake(threadId))
      // A failed ask is asked again next time.
      this.modelList.catch(() => (this.modelList = undefined))
    }
    return this.modelList
  }

  /** The thread's model, from its next turn on; kept for when it opens again. */
  async setModel(threadId: string, model: string | null): Promise<void> {
    await this.backend.setModel(this.mustBeAwake(threadId), model ?? undefined)
    this.store.setModel(threadId, model)
  }

  async setPermissionMode(threadId: string, mode: PermissionModeName): Promise<void> {
    await this.backend.setPermissionMode(this.mustBeAwake(threadId), mode)
    this.store.setPermissionMode(threadId, mode)
    // Plan mode is for one piece of work: it does not become where new threads start.
    if (mode !== 'plan') this.store.setDefaultMode(mode)
  }

  resolveApproval(threadId: string, requestId: string, decision: ApprovalDecision): void {
    this.backend.resolveApproval(this.mustBeAwake(threadId), requestId, decision)
  }

  listSessions(dir: string): Promise<SessionSummary[]> {
    return this.backend.listSessions(dir)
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
      // Up to now, what changed these sessions was this app.
      this.sessionInUse(threadId)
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
