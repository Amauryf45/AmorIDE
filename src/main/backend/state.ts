// The state of a thread, worked out from what its backend reports.
//
// Backends do not decide the state. They report facts (a message was sent,
// an approval is asked, the turn ended, a subagent started) and the functions
// here turn those into one state. So every backend gives the same answer, and
// the rules live in one place that tests can reach without a window or Claude.

import type { ThreadEvent, ThreadState } from '../../shared/types'
import type { BackendEvent, BackendEventSink, ThreadEventSink } from './types'

/** What must be remembered about a thread to know its state. */
export interface ThreadStatus {
  /** A turn is running: a message is being handled, or the thread started one by itself. */
  inTurn: boolean
  /** Approvals asked and not answered yet. */
  approvals: string[]
  /** Subagents and background commands that have started and not ended. */
  tasks: string[]
  /** The backend failed. Nothing more will come from this thread. */
  failed: boolean
  /** The app was closed while this thread was busy, and it has not been resumed. */
  interrupted: boolean
}

export const INITIAL_STATUS: ThreadStatus = {
  inTurn: false,
  approvals: [],
  tasks: [],
  failed: false,
  interrupted: false
}

/**
 * The one state shown for a thread. The order is what matters:
 * - a failure hides everything else;
 * - an approval comes before "working", because the thread is stuck until I answer,
 *   even when it is a subagent that asks after the turn ended;
 * - a turn that ended while something still runs alongside is not idle: the thread
 *   will start a new turn by itself when it finishes.
 */
export function stateOf(status: ThreadStatus): ThreadState {
  if (status.failed) return 'error'
  if (status.interrupted) return 'interrupted'
  if (status.approvals.length > 0) return 'waiting'
  if (status.inTurn) return 'running'
  if (status.tasks.length > 0) return 'background'
  return 'idle'
}

function without(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((entry) => entry !== id) : list
}

function inTurn(status: ThreadStatus): ThreadStatus {
  return status.inTurn && !status.interrupted
    ? status
    : { ...status, inTurn: true, interrupted: false }
}

/** What is known about a thread after one more event. Never changes its argument. */
export function advance(status: ThreadStatus, event: BackendEvent): ThreadStatus {
  switch (event.kind) {
    // "init" counts: Claude Code announces the session at the start of every
    // turn, including the turns a thread starts by itself.
    case 'sent':
    case 'init':
    case 'activity':
    case 'delta':
      return inTurn(status)
    case 'assistant':
      // A subagent writing does not mean the thread's own turn is running.
      return event.fromSubagent ? status : inTurn(status)
    case 'approval':
      return status.approvals.includes(event.requestId)
        ? status
        : { ...status, approvals: [...status.approvals, event.requestId] }
    case 'approval_resolved':
      return { ...status, approvals: without(status.approvals, event.requestId) }
    case 'result':
      return { ...status, inTurn: false }
    case 'task': {
      const { id, status: taskStatus } = event.patch
      // A change that says nothing about running or ended (progress) changes nothing here.
      if (taskStatus === undefined) return status
      if (taskStatus !== 'running') return { ...status, tasks: without(status.tasks, id) }
      return status.tasks.includes(id) ? status : { ...status, tasks: [...status.tasks, id] }
    }
    case 'tasks_running':
      // The backend's own list of what still runs wins over what was counted.
      return { ...status, tasks: event.ids }
    case 'error':
      return { ...status, failed: true }
    case 'closed':
      return { ...status, inTurn: false, approvals: [], tasks: [] }
    case 'restored':
      return { ...INITIAL_STATUS, interrupted: true }
    case 'reopened':
      return status.interrupted ? { ...status, interrupted: false } : status
    case 'commands':
    case 'mode':
    case 'raw':
      return status
  }
}

/** True for what only this file needs to hear. The window is not told. */
function isFact(event: BackendEvent): event is Exclude<BackendEvent, ThreadEvent> {
  return (
    event.kind === 'sent' ||
    event.kind === 'activity' ||
    event.kind === 'tasks_running' ||
    event.kind === 'closed' ||
    event.kind === 'restored' ||
    event.kind === 'reopened'
  )
}

export interface StateTrackerOptions {
  /**
   * How long a thread must stay idle before the window is told, in
   * milliseconds. Between two turns a thread is idle for an instant: when its
   * last subagent ends and it starts a turn by itself (25 ms, measured on
   * Claude Code on 2026-12-09), or between two queued messages. Nothing can
   * tell in advance that a turn is coming, so "idle" is only announced once it
   * has lasted. Zero announces it at once.
   */
  idleHoldMs?: number
}

/**
 * Sits between a backend and the window. Passes on what the backend reports,
 * and adds a "state" event each time a thread's state changes.
 */
export class StateTracker {
  private statuses = new Map<string, ThreadStatus>()
  /** The state the window was last told, per thread. */
  private told = new Map<string, ThreadState>()
  private holds = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly idleHoldMs: number

  constructor(
    private readonly forward: ThreadEventSink,
    options: StateTrackerOptions = {}
  ) {
    this.idleHoldMs = options.idleHoldMs ?? 0
  }

  /** Give this to the backend as the place to report to. */
  readonly sink: BackendEventSink = (threadId, event) => {
    const after = advance(this.statuses.get(threadId) ?? INITIAL_STATUS, event)
    this.statuses.set(threadId, after)
    // The event first, then the state it leads to: an approval card is on
    // screen when the thread turns to "needs you".
    if (!isFact(event)) this.forward(threadId, event)
    // A turn that was stopped or failed is not followed by another one: no reason to wait.
    const endedEarly = event.kind === 'result' && event.isError
    this.announce(threadId, stateOf(after), endedEarly)
  }

  private announce(threadId: string, state: ThreadState, atOnce: boolean): void {
    clearTimeout(this.holds.get(threadId))
    this.holds.delete(threadId)
    const told = this.told.get(threadId) ?? 'idle'
    if (state === told) return
    // Only the end of work is held back. A thread reopened after a restart is idle at once.
    const endOfWork = told === 'running' || told === 'background' || told === 'waiting'
    if (state === 'idle' && endOfWork && !atOnce && this.idleHoldMs > 0) {
      this.holds.set(
        threadId,
        setTimeout(() => {
          this.holds.delete(threadId)
          this.tell(threadId, 'idle')
        }, this.idleHoldMs)
      )
      return
    }
    this.tell(threadId, state)
  }

  private tell(threadId: string, state: ThreadState): void {
    this.told.set(threadId, state)
    this.forward(threadId, { kind: 'state', state })
  }

  /** The state a thread is in right now, whether or not the window was told yet. */
  stateOf(threadId: string): ThreadState {
    return stateOf(this.statuses.get(threadId) ?? INITIAL_STATUS)
  }

  /** Drops everything about a thread that was closed. */
  forget(threadId: string): void {
    clearTimeout(this.holds.get(threadId))
    this.holds.delete(threadId)
    this.statuses.delete(threadId)
    this.told.delete(threadId)
  }

  /** Cancels what is still held back. Called when the app quits. */
  stop(): void {
    for (const hold of this.holds.values()) clearTimeout(hold)
    this.holds.clear()
  }
}
