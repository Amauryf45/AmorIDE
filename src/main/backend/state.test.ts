import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ThreadEvent } from '../../shared/types'
import { INITIAL_STATUS, StateTracker, advance, stateOf } from './state'
import type { BackendEvent } from './types'

const sent: BackendEvent = { kind: 'sent' }
const result: BackendEvent = {
  kind: 'result',
  subtype: 'success',
  isError: false,
  durationMs: 10,
  text: ''
}
const delta: BackendEvent = { kind: 'delta', text: 'Hi' }
const ask = (requestId: string): BackendEvent => ({
  kind: 'approval',
  requestId,
  toolName: 'Write',
  input: {}
})
const answered = (requestId: string): BackendEvent => ({ kind: 'approval_resolved', requestId })
const task = (
  id: string,
  status?: 'running' | 'completed' | 'failed' | 'stopped'
): BackendEvent => ({
  kind: 'task',
  patch: { id, status }
})
const says = (fromSubagent: boolean): BackendEvent => ({
  kind: 'assistant',
  blocks: [{ type: 'text', text: 'Hi' }],
  fromSubagent,
  parentToolUseId: fromSubagent ? 'tool-1' : null
})
const init: BackendEvent = {
  kind: 'init',
  sessionId: 's1',
  model: 'some-model',
  cwd: '/work/demo',
  permissionMode: 'default',
  claudeCodeVersion: '0.0.0',
  tools: 0,
  skills: [],
  slashCommands: [],
  mcpServers: []
}

/** The state after each event, starting from a new thread. */
function states(events: BackendEvent[]): string[] {
  let status = INITIAL_STATUS
  return events.map((event) => {
    status = advance(status, event)
    return stateOf(status)
  })
}
const last = (events: BackendEvent[]): string => states(events).at(-1) ?? stateOf(INITIAL_STATUS)

describe('the state of a thread', () => {
  it('is idle before anything happens', () => {
    expect(stateOf(INITIAL_STATUS)).toBe('idle')
  })

  it('is running from the message to the end of the turn', () => {
    expect(states([sent, init, delta, says(false), result])).toEqual([
      'running',
      'running',
      'running',
      'running',
      'idle'
    ])
  })

  it('is idle again after a turn that was stopped or failed', () => {
    expect(last([sent, { ...result, isError: true, subtype: 'error_during_execution' }])).toBe(
      'idle'
    )
  })
})

describe('approvals (T2)', () => {
  it('needs me as soon as one is asked, and works again once all are answered', () => {
    expect(states([sent, ask('a'), ask('b'), answered('a'), answered('b'), result])).toEqual([
      'running',
      'waiting',
      'waiting',
      'waiting',
      'running',
      'idle'
    ])
  })

  it('still needs me when I send another message while it waits', () => {
    expect(last([sent, ask('a'), sent])).toBe('waiting')
  })

  it('needs me when a subagent asks after the turn ended, then goes back to background', () => {
    expect(states([sent, task('t', 'running'), result, ask('a'), answered('a')])).toEqual([
      'running',
      'running',
      'background',
      'waiting',
      'background'
    ])
  })

  it('ignores an answer to an approval it never saw, and one asked twice', () => {
    expect(last([sent, answered('ghost')])).toBe('running')
    expect(last([sent, ask('a'), ask('a'), answered('a')])).toBe('running')
  })
})

describe('subagents and background commands', () => {
  it('is not idle when the turn ends while something still runs alongside', () => {
    expect(states([sent, task('a', 'running'), task('b', 'running'), result])).toEqual([
      'running',
      'running',
      'running',
      'background'
    ])
  })

  it('goes idle only when the last one has ended, whatever way it ended', () => {
    const start = [sent, task('a', 'running'), task('b', 'running'), task('c', 'running'), result]
    expect(
      states([...start, task('a', 'completed'), task('b', 'failed'), task('c', 'stopped')]).slice(
        -3
      )
    ).toEqual(['background', 'background', 'idle'])
  })

  it('is running again when the thread starts a turn by itself', () => {
    const ended = [sent, task('a', 'running'), result, task('a', 'completed')]
    expect(last(ended)).toBe('idle')
    // Claude Code announces the session at the start of that turn, before any text.
    expect(last([...ended, init])).toBe('running')
    expect(last([...ended, { kind: 'activity' }])).toBe('running')
    expect(last([...ended, delta])).toBe('running')
    expect(last([...ended, init, result])).toBe('idle')
  })

  it('wakes from background too, when the thread speaks before they have all ended', () => {
    expect(states([sent, task('a', 'running'), result, says(false), result])).toEqual([
      'running',
      'running',
      'background',
      'running',
      'background'
    ])
  })

  it('does not take a subagent writing for the thread working', () => {
    expect(last([sent, task('a', 'running'), result, says(true)])).toBe('background')
  })

  it('ignores progress, which says nothing about running or ended', () => {
    expect(last([sent, task('a', 'running'), result, task('a')])).toBe('background')
    expect(last([sent, result, task('late')])).toBe('idle')
  })

  it("takes the backend's own list of what runs over what it counted", () => {
    const start = [sent, task('a', 'running'), task('b', 'running'), result]
    expect(last([...start, { kind: 'tasks_running', ids: [] }])).toBe('idle')
    expect(last([sent, result, { kind: 'tasks_running', ids: ['x'] }])).toBe('background')
  })
})

describe('failures and endings', () => {
  it('stays in error once the backend has failed', () => {
    const error: BackendEvent = { kind: 'error', message: 'Claude Code could not start.' }
    expect(states([sent, error, sent, delta, result])).toEqual([
      'running',
      'error',
      'error',
      'error',
      'error'
    ])
  })

  it('is idle when the backend ends the thread, whatever was pending', () => {
    expect(last([sent, ask('a'), task('t', 'running'), { kind: 'closed' }])).toBe('idle')
  })
})

describe('after a restart (T6)', () => {
  it('shows a thread that was busy as interrupted, until it is used again', () => {
    expect(last([{ kind: 'restored' }])).toBe('interrupted')
    expect(last([{ kind: 'restored' }, sent])).toBe('running')
    expect(last([{ kind: 'restored' }, sent, result])).toBe('idle')
  })

  it('is idle once reopened, without a message being sent', () => {
    expect(last([{ kind: 'restored' }, { kind: 'reopened' }])).toBe('idle')
    // Reopening a thread that was not interrupted changes nothing.
    expect(last([sent, { kind: 'reopened' }])).toBe('running')
  })

  it('forgets what was pending before the restart', () => {
    expect(last([sent, ask('a'), task('t', 'running'), { kind: 'restored' }, sent, result])).toBe(
      'idle'
    )
  })
})

describe('advance', () => {
  it('never changes the status it was given', () => {
    const before = advance(advance(INITIAL_STATUS, sent), ask('a'))
    const copy = structuredClone(before)
    for (const event of [
      answered('a'),
      task('t', 'running'),
      result,
      { kind: 'closed' } as const
    ]) {
      advance(before, event)
    }
    expect(before).toEqual(copy)
  })

  it('leaves the state alone for events that say nothing about it', () => {
    const busy = advance(INITIAL_STATUS, sent)
    expect(advance(busy, { kind: 'commands', commands: [] })).toBe(busy)
    expect(advance(busy, { kind: 'raw', type: 'system', subtype: 'status' })).toBe(busy)
  })
})

describe('the tracker between a backend and the window', () => {
  function setup(): { tracker: StateTracker; seen: [string, ThreadEvent][] } {
    const seen: [string, ThreadEvent][] = []
    return { tracker: new StateTracker((id, event) => seen.push([id, event])), seen }
  }
  const kinds = (seen: [string, ThreadEvent][]): string[] =>
    seen.map(([, event]) => (event.kind === 'state' ? `state:${event.state}` : event.kind))

  it('passes events on and adds the state each time it changes, after the event', () => {
    const { tracker, seen } = setup()
    for (const event of [sent, init, ask('a'), answered('a'), delta, result]) {
      tracker.sink('t', event)
    }
    expect(kinds(seen)).toEqual([
      'state:running',
      'init',
      'approval',
      'state:waiting',
      'approval_resolved',
      'state:running',
      'delta',
      'result',
      'state:idle'
    ])
  })

  it('keeps to itself what the window has no use for', () => {
    const { tracker, seen } = setup()
    tracker.sink('t', { kind: 'activity' })
    tracker.sink('t', { kind: 'tasks_running', ids: ['x'] })
    tracker.sink('t', { kind: 'closed' })
    expect(kinds(seen)).toEqual(['state:running', 'state:idle'])
  })

  it('keeps threads apart', () => {
    const { tracker, seen } = setup()
    tracker.sink('a', sent)
    tracker.sink('b', sent)
    tracker.sink('a', result)
    expect(
      seen.map(([id, event]) => [id, event.kind === 'state' ? event.state : event.kind])
    ).toEqual([
      ['a', 'running'],
      ['b', 'running'],
      ['a', 'result'],
      ['a', 'idle']
    ])
  })
})

describe('the short idle between two turns', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  function held(): { tracker: StateTracker; told: string[] } {
    vi.useFakeTimers()
    const told: string[] = []
    const tracker = new StateTracker(
      (_id, event) => {
        if (event.kind === 'state') told.push(event.state)
      },
      { idleHoldMs: 300 }
    )
    return { tracker, told }
  }

  it('is not shown when the thread starts a turn by itself right after its last subagent', () => {
    const { tracker, told } = held()
    for (const event of [sent, task('a', 'running'), result, task('a', 'completed')]) {
      tracker.sink('t', event)
    }
    // The thread is idle for an instant: 25 ms on Claude Code.
    expect(tracker.stateOf('t')).toBe('idle')
    vi.advanceTimersByTime(25)
    tracker.sink('t', init)
    tracker.sink('t', result)
    vi.advanceTimersByTime(1000)
    expect(told).toEqual(['running', 'background', 'running', 'idle'])
  })

  it('is not shown between two queued messages', () => {
    const { tracker, told } = held()
    for (const event of [sent, sent, result, init, result]) tracker.sink('t', event)
    vi.advanceTimersByTime(1000)
    expect(told).toEqual(['running', 'idle'])
  })

  it('shows idle once it has lasted', () => {
    const { tracker, told } = held()
    tracker.sink('t', sent)
    tracker.sink('t', result)
    vi.advanceTimersByTime(299)
    expect(told).toEqual(['running'])
    vi.advanceTimersByTime(1)
    expect(told).toEqual(['running', 'idle'])
  })

  it('shows idle at once after a turn that was stopped', () => {
    const { tracker, told } = held()
    tracker.sink('t', sent)
    tracker.sink('t', { ...result, isError: true, subtype: 'error_during_execution' })
    expect(told).toEqual(['running', 'idle'])
  })

  it('never delays "needs me", an error, or a thread reopened after a restart', () => {
    const { tracker, told } = held()
    tracker.sink('t', sent)
    tracker.sink('t', ask('a'))
    tracker.sink('t', { kind: 'error', message: 'It failed.' })
    tracker.sink('u', { kind: 'restored' })
    tracker.sink('u', { kind: 'reopened' })
    expect(told).toEqual(['running', 'waiting', 'error', 'interrupted', 'idle'])
  })

  it('tells nothing more about a thread that was closed while idle was held back', () => {
    const { tracker, told } = held()
    tracker.sink('t', sent)
    tracker.sink('t', result)
    tracker.forget('t')
    vi.advanceTimersByTime(1000)
    expect(told).toEqual(['running'])
  })
})
