import { describe, expect, it } from 'vitest'
import type { SlashCommandInfo, ThreadEvent } from '../../shared/types'
import {
  matchCommands,
  reducer,
  runningTasks,
  slashQuery,
  toolSummary,
  type Action,
  type ThreadView
} from './model'

const CWD = '/work/demo'

/** A thread that received these events, one per millisecond from 1000. */
function threadAfter(events: ThreadEvent[], before: Action[] = []): ThreadView {
  const actions: Action[] = [
    { type: 'created', id: 't', cwd: CWD, title: 'Demo' },
    ...before,
    ...events.map((event, index): Action => ({ type: 'event', id: 't', event, at: 1000 + index }))
  ]
  return actions.reduce(reducer, [])[0]
}

function command(name: string, extra: Partial<SlashCommandInfo> = {}): SlashCommandInfo {
  return { name, description: '', argumentHint: '', aliases: [], builtin: false, ...extra }
}

const init: ThreadEvent = {
  kind: 'init',
  sessionId: 's1',
  model: 'some-model',
  cwd: CWD,
  permissionMode: 'default',
  claudeCodeVersion: '0.0.0',
  tools: 3,
  skills: ['a'],
  slashCommands: ['a', 'b'],
  mcpServers: []
}

describe('slashQuery', () => {
  it('reads what follows a slash that starts the message', () => {
    expect(slashQuery('/')).toBe('')
    expect(slashQuery('/Hel')).toBe('hel')
    expect(slashQuery('/plugin:skill')).toBe('plugin:skill')
  })

  it('is undefined once the name is over, for a path, and for a slash later on', () => {
    expect(slashQuery('/commit now')).toBeUndefined()
    expect(slashQuery('/commit ')).toBeUndefined()
    expect(slashQuery('/Users/me')).toBeUndefined()
    expect(slashQuery('see a/b')).toBeUndefined()
    expect(slashQuery('')).toBeUndefined()
  })
})

describe('matchCommands', () => {
  const list = [
    command('preview', { description: 'Shows how a review would look' }),
    command('review-ui'),
    command('pr-review'),
    command('plugin:review'),
    command('usage', { aliases: ['cost'] }),
    command('review'),
    command('notes', { description: 'Write a review of the day' })
  ]
  const names = (query: string): string[] => matchCommands(list, query).map((c) => c.name)

  it('returns the whole list, in its order, when nothing is typed yet', () => {
    expect(matchCommands(list, '')).toEqual(list)
  })

  it('puts the exact name first, then names that start with the text, then the rest', () => {
    expect(names('review')).toEqual([
      'review', // exact
      'review-ui', // starts with it
      'pr-review', // a part of the name starts with it
      'plugin:review',
      'preview', // contains it
      'notes' // only the description mentions it
    ])
  })

  it('finds a command by its other names', () => {
    expect(names('cost')).toEqual(['usage'])
    expect(names('co')).toEqual(['usage'])
  })

  it('searches descriptions only from three letters on', () => {
    expect(names('da')).toEqual([])
    expect(names('day')).toEqual(['notes'])
  })

  it('returns nothing when nothing fits', () => {
    expect(names('zzz')).toEqual([])
  })
})

describe('toolSummary', () => {
  it('shows a path inside the thread folder without the folder', () => {
    expect(toolSummary({ file_path: `${CWD}/src/a.ts` }, CWD)).toBe('src/a.ts')
    expect(toolSummary({ file_path: '/elsewhere/a.ts' }, CWD)).toBe('/elsewhere/a.ts')
  })

  it('puts a command on one line', () => {
    expect(toolSummary({ command: 'echo a\n  echo b' }, CWD)).toBe('echo a echo b')
  })

  it('is empty when the input has nothing to show', () => {
    expect(toolSummary({ count: 3 }, CWD)).toBe('')
    expect(toolSummary(null, CWD)).toBe('')
  })
})

describe('a thread receiving events', () => {
  it('starts idle and follows the state it is told', () => {
    expect(threadAfter([]).state).toBe('idle')
    expect(threadAfter([{ kind: 'state', state: 'waiting' }]).state).toBe('waiting')
  })

  it('shows the session once, although Claude Code announces it every turn', () => {
    const thread = threadAfter([init, { ...init, permissionMode: 'plan' }])
    expect(thread.items.filter((item) => item.kind === 'session')).toHaveLength(1)
    expect(thread.mode).toBe('plan')
  })

  it('gathers streamed text, then replaces it by the finished message', () => {
    const streaming = threadAfter([
      { kind: 'delta', text: 'Hel' },
      { kind: 'delta', text: 'lo' }
    ])
    expect(streaming.streaming).toBe('Hello')

    const done = threadAfter([
      { kind: 'delta', text: 'Hello' },
      {
        kind: 'assistant',
        blocks: [{ type: 'text', text: 'Hello' }],
        fromSubagent: false,
        parentToolUseId: null
      }
    ])
    expect(done.streaming).toBe('')
    expect(done.items).toEqual([{ kind: 'assistant', text: 'Hello' }])
  })

  it('keeps approvals until each one is resolved', () => {
    const asked = threadAfter([
      { kind: 'approval', requestId: 'r1', toolName: 'Write', input: {} },
      { kind: 'approval', requestId: 'r2', toolName: 'Bash', input: {} },
      { kind: 'approval_resolved', requestId: 'r1' }
    ])
    expect(asked.approvals.map((a) => a.requestId)).toEqual(['r2'])
  })

  it('says the turn was stopped by the user, not that it failed', () => {
    const result: ThreadEvent = {
      kind: 'result',
      subtype: 'error_during_execution',
      isError: true,
      durationMs: 1200,
      text: ''
    }
    const stopped = threadAfter([result], [{ type: 'stopRequested', id: 't' }])
    expect(stopped.items.at(-1)).toEqual({
      kind: 'note',
      tone: 'quiet',
      text: 'You stopped this turn.'
    })
    expect(stopped.stopRequested).toBe(false)

    const failed = threadAfter([result])
    expect(failed.items.at(-1)).toMatchObject({ kind: 'note', tone: 'error' })
  })

  it('replaces the list of commands when a new one arrives', () => {
    expect(threadAfter([]).commands).toBeUndefined()
    const thread = threadAfter([
      { kind: 'commands', commands: [command('a')] },
      { kind: 'commands', commands: [command('b'), command('c')] }
    ])
    expect(thread.commands?.map((c) => c.name)).toEqual(['b', 'c'])
  })

  it('counts what it cannot show yet', () => {
    const thread = threadAfter([
      { kind: 'raw', type: 'system', subtype: 'status' },
      { kind: 'raw', type: 'system', subtype: 'status' },
      { kind: 'raw', type: 'rate_limit_event' }
    ])
    expect(thread.rawTypes).toEqual({ 'system/status': 2, rate_limit_event: 1 })
  })
})

describe('subagents and background commands', () => {
  const started: ThreadEvent = {
    kind: 'task',
    patch: {
      id: 'task-1',
      toolUseId: 'tool-1',
      kind: 'agent',
      title: 'Count the files',
      agentType: 'general-purpose',
      status: 'running'
    }
  }

  it('keeps what is known when a later change carries only some fields', () => {
    const thread = threadAfter([
      started,
      { kind: 'task', patch: { id: 'task-1', activity: 'Listing', toolUses: 2, tokens: 900 } }
    ])
    expect(thread.tasks).toHaveLength(1)
    expect(thread.tasks[0]).toMatchObject({
      title: 'Count the files',
      kind: 'agent',
      status: 'running',
      activity: 'Listing',
      toolUses: 2,
      tokens: 900,
      startedAt: 1000
    })
    expect(runningTasks(thread)).toHaveLength(1)
  })

  it('notes when one ends, and no longer counts it as running', () => {
    const thread = threadAfter([
      started,
      { kind: 'task', patch: { id: 'task-1', status: 'completed', summary: 'There are 4.' } }
    ])
    expect(thread.tasks[0]).toMatchObject({
      status: 'completed',
      summary: 'There are 4.',
      endedAt: 1001
    })
    expect(runningTasks(thread)).toHaveLength(0)
  })

  it('shows a task it never saw start, rather than dropping it', () => {
    const thread = threadAfter([{ kind: 'task', patch: { id: 'late', activity: 'Working' } }])
    expect(thread.tasks[0]).toMatchObject({
      id: 'late',
      status: 'running',
      title: 'Background task'
    })
  })

  it("files a subagent's tool calls under its own card, not in the conversation", () => {
    const thread = threadAfter([
      started,
      {
        kind: 'assistant',
        blocks: [
          { type: 'text', text: 'I will list them.' },
          { type: 'tool_use', name: 'Bash', input: { command: 'ls' } }
        ],
        fromSubagent: true,
        parentToolUseId: 'tool-1'
      }
    ])
    expect(thread.items).toEqual([])
    expect(thread.tasks[0].steps).toEqual([{ name: 'Bash', summary: 'ls' }])
  })

  it('keeps the main reply streaming while a subagent writes', () => {
    const thread = threadAfter([
      { kind: 'delta', text: 'Main reply so far' },
      {
        kind: 'assistant',
        blocks: [{ type: 'text', text: 'Subagent talking' }],
        fromSubagent: true,
        parentToolUseId: 'unknown-tool'
      }
    ])
    expect(thread.streaming).toBe('Main reply so far')
    expect(thread.items).toEqual([])
  })
})

describe('what the user does', () => {
  it('adds a sent message with its images', () => {
    const [thread] = [
      { type: 'created', id: 't', cwd: CWD, title: 'Demo' } as Action,
      { type: 'userMessage', id: 't', text: 'Look', images: ['data:image/png;base64,AA'] } as Action
    ].reduce(reducer, [])
    expect(thread.items).toEqual([
      { kind: 'user', text: 'Look', images: ['data:image/png;base64,AA'], pastImages: 0 }
    ])
  })

  it('puts past messages before what already happened in the thread', () => {
    const thread = threadAfter(
      [],
      [
        { type: 'note', id: 't', text: 'Live note', tone: 'quiet' },
        {
          type: 'history',
          id: 't',
          history: {
            omitted: 2,
            items: [
              { kind: 'user', text: 'Old question', images: 1 },
              { kind: 'assistant', text: 'Old answer' }
            ]
          }
        }
      ]
    )
    expect(thread.items).toEqual([
      { kind: 'note', tone: 'quiet', text: '2 earlier items are not shown.' },
      { kind: 'user', text: 'Old question', images: [], pastImages: 1 },
      { kind: 'assistant', text: 'Old answer' },
      { kind: 'note', tone: 'quiet', text: 'Resumed here.' },
      { kind: 'note', tone: 'quiet', text: 'Live note' }
    ])
  })

  it('leaves other threads alone', () => {
    const threads = [
      { type: 'created', id: 'a', cwd: CWD, title: 'A' } as Action,
      { type: 'created', id: 'b', cwd: CWD, title: 'B' } as Action,
      { type: 'event', id: 'b', event: { kind: 'state', state: 'running' }, at: 1 } as Action
    ].reduce(reducer, [])
    expect(threads.map((t) => t.state)).toEqual(['idle', 'running'])
  })
})

describe('threads kept from an earlier run', () => {
  const listed: Action = {
    type: 'listed',
    threads: [
      { id: 'old', title: 'Old one', cwd: CWD, state: 'interrupted', awake: false },
      { id: 't', title: 'Demo, as the app knows it', cwd: CWD, state: 'idle', awake: true }
    ]
  }

  it('join the list without their messages, and leave a thread already shown as it is', () => {
    const threads = [
      { type: 'created', id: 't', cwd: CWD, title: 'Demo' } as Action,
      { type: 'userMessage', id: 't', text: 'Hello', images: [] } as Action,
      listed
    ].reduce(reducer, [])
    expect(threads.map((t) => [t.id, t.title, t.state, t.loaded, t.items.length])).toEqual([
      ['t', 'Demo', 'idle', true, 1],
      ['old', 'Old one', 'interrupted', false, 0]
    ])
  })

  it('are loaded once their past messages arrive, with a word on the unfinished turn', () => {
    const [thread] = [
      listed,
      {
        type: 'history',
        id: 'old',
        wasInterrupted: true,
        history: { omitted: 0, items: [{ kind: 'assistant', text: 'Old answer' }] }
      } as Action
    ].reduce(reducer, [])
    expect(thread.loaded).toBe(true)
    expect(thread.items.map((item) => ('text' in item ? item.text : item.kind))).toEqual([
      'Old answer',
      'AmorIDE was closed while this thread was working. Its last turn may be unfinished.',
      'Resumed here.'
    ])
  })

  it('are loaded too when they never had a turn', () => {
    const [thread] = [listed, { type: 'opened', id: 'old' } as Action].reduce(reducer, [])
    expect(thread).toMatchObject({ loaded: true, items: [] })
  })

  it('leave the list when closed', () => {
    const threads = [listed, { type: 'removed', id: 'old' } as Action].reduce(reducer, [])
    expect(threads.map((t) => t.id)).toEqual(['t'])
  })
})
