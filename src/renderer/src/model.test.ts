import { describe, expect, it } from 'vitest'
import type { SlashCommandInfo, ThreadEvent } from '../../shared/types'
import {
  NO_CHOICE,
  todoText,
  todosAfter,
  ago,
  answerOf,
  answersOf,
  matchCommands,
  modeAfterPlan,
  pick,
  readPlan,
  readQuestions,
  reducer,
  runningTasks,
  slashQuery,
  splitTaskNote,
  toolSummary,
  waitingIn,
  withTaskNote,
  type Action,
  type QuestionView,
  type ThreadView
} from './model'

const CWD = '/work/demo'

/** A thread that received these events, one per millisecond from 1000. */
function threadAfter(events: ThreadEvent[], before: Action[] = []): ThreadView {
  const actions: Action[] = [
    { type: 'created', id: 't', workspaceId: 'main', cwd: CWD, title: 'Demo' },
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

  it('marks the answer of a finished turn as not read, until the thread is seen', () => {
    const result: ThreadEvent = {
      kind: 'result',
      subtype: 'success',
      isError: false,
      durationMs: 800,
      text: 'Done'
    }
    expect(threadAfter([]).unread).toBeFalsy()
    expect(threadAfter([result]).unread).toBe(true)
    const actions: Action[] = [
      { type: 'created', id: 't', workspaceId: 'main', cwd: CWD, title: 'Demo' },
      { type: 'event', id: 't', event: result, at: 1000 },
      { type: 'seen', id: 't' }
    ]
    const seen = actions.reduce(reducer, [])
    expect(seen[0].unread).toBe(false)
    // Seeing a thread with nothing new keeps the list as it is.
    expect(reducer(seen, { type: 'seen', id: 't' })).toBe(seen)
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
      { type: 'created', id: 't', workspaceId: 'main', cwd: CWD, title: 'Demo' } as Action,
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
      { kind: 'user', text: 'Old question', images: [], pastImages: 1 },
      { kind: 'assistant', text: 'Old answer' },
      { kind: 'note', tone: 'quiet', text: 'Resumed here.' },
      { kind: 'note', tone: 'quiet', text: 'Live note' }
    ])
    // Two older messages are not in the window. They can be asked for.
    expect(thread.earlier).toBe(2)
  })

  it('puts an earlier page of past messages above the ones shown, until none is left', () => {
    const thread = threadAfter(
      [],
      [
        {
          type: 'history',
          id: 't',
          history: { omitted: 2, items: [{ kind: 'assistant', text: 'Third' }] }
        },
        {
          type: 'earlier',
          id: 't',
          history: {
            omitted: 0,
            items: [
              { kind: 'user', text: 'First', images: 0 },
              { kind: 'assistant', text: 'Second' }
            ]
          }
        }
      ]
    )
    expect(thread.items.map((item) => ('text' in item ? item.text : ''))).toEqual([
      'First',
      'Second',
      'Third',
      'Resumed here.'
    ])
    expect(thread.earlier).toBe(0)
  })

  it('leaves other threads alone', () => {
    const threads = [
      { type: 'created', id: 'a', workspaceId: 'main', cwd: CWD, title: 'A' } as Action,
      { type: 'created', id: 'b', workspaceId: 'main', cwd: CWD, title: 'B' } as Action,
      { type: 'event', id: 'b', event: { kind: 'state', state: 'running' }, at: 1 } as Action
    ].reduce(reducer, [])
    expect(threads.map((t) => t.state)).toEqual(['idle', 'running'])
  })
})

describe('threads kept from an earlier run', () => {
  const listed: Action = {
    type: 'listed',
    threads: [
      {
        id: 'old',
        workspaceId: 'personal',
        title: 'Old one',
        cwd: CWD,
        state: 'interrupted',
        awake: false,
        taskId: 'DEMO-7',
        stepId: null,
        taskNoteFor: 'DEMO-7',
        lastActivity: 5000,
        permissionMode: null,
        model: null,
        unread: false
      },
      {
        id: 't',
        workspaceId: 'main',
        title: 'Demo, as the app knows it',
        cwd: CWD,
        state: 'idle',
        awake: true,
        taskId: null,
        stepId: null,
        taskNoteFor: null,
        lastActivity: 6000,
        permissionMode: null,
        model: null,
        unread: false
      }
    ]
  }

  it('join the list without their messages, and leave a thread already shown as it is', () => {
    const threads = [
      { type: 'created', id: 't', workspaceId: 'main', cwd: CWD, title: 'Demo' } as Action,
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

  it('keep the task they are linked to, and the link can be changed', () => {
    const threads = [listed, { type: 'linked', id: 't', taskId: 'DEMO-9' } as Action].reduce(
      reducer,
      []
    )
    expect(threads.map((t) => [t.id, t.taskId])).toEqual([
      ['old', 'DEMO-7'],
      ['t', 'DEMO-9']
    ])
  })

  it('leave the list when closed', () => {
    const threads = [listed, { type: 'removed', id: 'old' } as Action].reduce(reducer, [])
    expect(threads.map((t) => t.id)).toEqual(['t'])
  })
})

describe('a question from Claude', () => {
  const drink: QuestionView = {
    question: 'Tea or coffee?',
    header: 'Drink',
    multiSelect: false,
    options: [
      { label: 'Tea', description: 'Hot.' },
      { label: 'Coffee', description: '' }
    ]
  }
  const extras: QuestionView = {
    question: 'Which extras?',
    header: 'Extras',
    multiSelect: true,
    options: ['Sugar', 'Biscuit', 'Napkin'].map((label) => ({ label, description: '' }))
  }

  it('is read from the request, with what is missing filled in', () => {
    expect(
      readQuestions({
        questions: [
          {
            question: 'Tea or coffee?',
            header: 'Drink',
            multiSelect: false,
            options: [{ label: 'Tea', description: 'Hot.' }, { label: 'Coffee' }]
          }
        ]
      })
    ).toMatchObject([drink])
  })

  it('keeps the preview of an option, and drops an empty one', () => {
    const [question] =
      readQuestions({
        questions: [
          {
            question: 'Which layout?',
            options: [
              { label: 'A', preview: '```\n| a |\n```' },
              { label: 'B', preview: '  ' },
              { label: 'C', preview: 7 }
            ]
          }
        ]
      }) ?? []
    expect(question.options.map((option) => option.preview)).toEqual([
      '```\n| a |\n```',
      undefined,
      undefined
    ])
  })

  it('is not read when the request has another shape', () => {
    expect(readQuestions(null)).toBeUndefined()
    expect(readQuestions({ questions: [] })).toBeUndefined()
    expect(readQuestions({ questions: [{ question: 'Why?' }] })).toBeUndefined()
    expect(readQuestions({ questions: [{ question: 'Why?', options: [{}] }] })).toBeUndefined()
  })

  it('takes one choice when only one is allowed', () => {
    const tea = pick(drink, NO_CHOICE, 'Tea')
    const coffee = pick(drink, tea, 'Coffee')
    expect(answerOf(drink, tea)).toBe('Tea')
    expect(answerOf(drink, coffee)).toBe('Coffee')
  })

  it('takes several choices when allowed, in the order they are offered', () => {
    let choice = pick(extras, NO_CHOICE, 'Napkin')
    choice = pick(extras, choice, 'Sugar')
    expect(answerOf(extras, choice)).toBe('Sugar, Napkin')
    choice = pick(extras, choice, 'Sugar')
    expect(answerOf(extras, choice)).toBe('Napkin')
  })

  it('takes my own words, alone or after the choices', () => {
    expect(answerOf(drink, { picked: [], other: ' Water ', otherOn: true })).toBe('Water')
    expect(answerOf(extras, { picked: ['Sugar'], other: 'A spoon', otherOn: true })).toBe(
      'Sugar, A spoon'
    )
  })

  it('drops my own words once an offered choice replaces them', () => {
    const typed = { picked: [], other: 'Water', otherOn: true }
    expect(answerOf(drink, pick(drink, typed, 'Tea'))).toBe('Tea')
    // Typed and then switched off: the words stay in the box and do not count.
    expect(answerOf(extras, { picked: [], other: 'A spoon', otherOn: false })).toBeUndefined()
  })

  it('has no answer while nothing is chosen, or only spaces are typed', () => {
    expect(answerOf(drink, NO_CHOICE)).toBeUndefined()
    expect(answerOf(drink, { picked: [], other: '   ', otherOn: true })).toBeUndefined()
  })

  it('is sent only when every question has an answer, by question text', () => {
    const tea = pick(drink, NO_CHOICE, 'Tea')
    expect(answersOf([drink, extras], [tea, NO_CHOICE])).toBeUndefined()
    expect(answersOf([drink, extras], [tea, pick(extras, NO_CHOICE, 'Biscuit')])).toEqual({
      'Tea or coffee?': 'Tea',
      'Which extras?': 'Biscuit'
    })
  })
})

describe('a proposed plan', () => {
  it('is read with its text and, when given, its file', () => {
    expect(readPlan({ plan: '# Plan', planFilePath: '/work/demo/plan.md' })).toEqual({
      plan: '# Plan',
      planFilePath: '/work/demo/plan.md'
    })
    expect(readPlan({ plan: '# Plan' })).toEqual({ plan: '# Plan', planFilePath: undefined })
  })

  it('is not read when the request carries no plan', () => {
    expect(readPlan({})).toBeUndefined()
    expect(readPlan({ plan: '  ' })).toBeUndefined()
    expect(readPlan(null)).toBeUndefined()
  })

  it('offers first the mode the thread was in before plan mode', () => {
    const mode = (value: string): ThreadEvent => ({ kind: 'mode', mode: value })
    // Not known: the thread was first seen in plan mode.
    expect(modeAfterPlan(threadAfter([{ ...init, permissionMode: 'plan' }]))).toBe('default')
    expect(modeAfterPlan(threadAfter([init, mode('auto'), mode('plan')]))).toBe('auto')
    // Still remembered when the session is announced again, in plan mode, at the next turn.
    expect(
      modeAfterPlan(
        threadAfter([init, mode('acceptEdits'), mode('plan'), { ...init, permissionMode: 'plan' }])
      )
    ).toBe('acceptEdits')
    // A mode this app has no name for is not offered.
    expect(modeAfterPlan(threadAfter([init, mode('dontAsk'), mode('plan')]))).toBe('default')
  })

  it('remembers that mode too when I switch to plan mode myself', () => {
    const [thread] = [
      { type: 'created', id: 't', workspaceId: 'main', cwd: CWD, title: 'Demo' } as Action,
      { type: 'event', id: 't', event: init, at: 1 } as Action,
      { type: 'mode', id: 't', mode: 'acceptEdits' } as Action,
      { type: 'mode', id: 't', mode: 'plan' } as Action
    ].reduce(reducer, [])
    expect(modeAfterPlan(thread)).toBe('acceptEdits')
  })

  it('changes the mode shown for the thread once approved', () => {
    const thread = threadAfter([init, { kind: 'mode', mode: 'acceptEdits' }])
    expect(thread.mode).toBe('acceptEdits')
  })
})

describe('workspaces', () => {
  const threads = [
    { type: 'created', id: 'w1', workspaceId: 'main', cwd: CWD, title: 'Work one' } as Action,
    { type: 'created', id: 'w2', workspaceId: 'main', cwd: CWD, title: 'Work two' } as Action,
    { type: 'created', id: 'p1', workspaceId: 'personal', cwd: CWD, title: 'Mine' } as Action,
    { type: 'event', id: 'w1', event: { kind: 'state', state: 'waiting' }, at: 1 } as Action,
    { type: 'event', id: 'w2', event: { kind: 'state', state: 'running' }, at: 1 } as Action
  ].reduce(reducer, [])

  it('keep the workspace each thread was created in, and the one a remembered thread has', () => {
    expect(threads.map((thread) => [thread.id, thread.workspaceId])).toEqual([
      ['w1', 'main'],
      ['w2', 'main'],
      ['p1', 'personal']
    ])
  })

  it('count the threads that wait for me, per workspace', () => {
    expect(waitingIn(threads, 'main')).toBe(1)
    expect(waitingIn(threads, 'personal')).toBe(0)
    expect(waitingIn(threads, 'nowhere')).toBe(0)
  })
})

describe('the name and the last activity of a thread', () => {
  const created: Action = {
    type: 'created',
    id: 't',
    workspaceId: 'main',
    cwd: CWD,
    title: 'Dark mode',
    taskId: 'DEMO-101',
    at: 1000
  }
  const event = (kind: ThreadEvent, at: number): Action => ({
    type: 'event',
    id: 't',
    event: kind,
    at
  })

  it('start with the task it was created for and the time it was created', () => {
    const [thread] = [created].reduce(reducer, [])
    expect(thread).toMatchObject({ taskId: 'DEMO-101', lastActivity: 1000, title: 'Dark mode' })
  })

  it('can be renamed', () => {
    const [thread] = [
      created,
      { type: 'renamed', id: 't', title: 'Dark mode, again' } as Action
    ].reduce(reducer, [])
    expect(thread.title).toBe('Dark mode, again')
  })

  it('moves forward with what the thread does, and never back', () => {
    const [thread] = [
      created,
      event({ kind: 'delta', text: 'Hi' }, 5000),
      event({ kind: 'state', state: 'idle' }, 4000)
    ].reduce(reducer, [])
    expect(thread.lastActivity).toBe(5000)
  })

  it('does not move for what is not the thread doing something', () => {
    const [thread] = [
      created,
      event({ kind: 'commands', commands: [] }, 9000),
      event({ kind: 'raw', type: 'system', subtype: 'status' }, 9500)
    ].reduce(reducer, [])
    expect(thread.lastActivity).toBe(1000)
  })

  it('comes from the app for a thread kept from an earlier run', () => {
    const threads = [
      {
        type: 'listed',
        threads: [
          {
            id: 'old',
            workspaceId: 'main',
            title: 'Old',
            cwd: CWD,
            state: 'idle',
            awake: false,
            taskId: null,
            lastActivity: 7000,
            permissionMode: null,
            model: null,
            unread: false
          }
        ]
      } as Action
    ].reduce(reducer, [])
    expect(threads[0].lastActivity).toBe(7000)
  })

  it('reads as a few characters', () => {
    const minute = 60_000
    expect(ago(1000, 1000 + 59_000)).toBe('now')
    expect(ago(1000, 1000 + 5 * minute)).toBe('5 min')
    expect(ago(1000, 1000 + 59 * minute)).toBe('59 min')
    expect(ago(1000, 1000 + 60 * minute)).toBe('1 h')
    expect(ago(1000, 1000 + 23 * 60 * minute)).toBe('23 h')
    expect(ago(1000, 1000 + 49 * 60 * minute)).toBe('2 d')
    // A clock that went back must not show a negative time.
    expect(ago(5000, 1000)).toBe('now')
  })
})

describe('telling Claude about the task of a thread', () => {
  const NOTE =
    'This thread is about the task "Dark mode", id DEMO-7.\nIts files are in /work/tasks/DEMO-7.'

  it('puts the note before what I wrote, between two marks', () => {
    expect(withTaskNote(NOTE, 'Start with the toggle')).toBe(
      `<task-note>\n${NOTE}\n</task-note>\n\nStart with the toggle`
    )
    // A message of images only is the note alone.
    expect(withTaskNote(NOTE, '')).toBe(`<task-note>\n${NOTE}\n</task-note>`)
  })

  it('finds the note again in a message, and leaves any other message as it is', () => {
    expect(splitTaskNote(withTaskNote(NOTE, 'Start with\n\nthe toggle'))).toEqual({
      note: NOTE,
      text: 'Start with\n\nthe toggle'
    })
    expect(splitTaskNote(withTaskNote(NOTE, ''))).toEqual({ note: NOTE, text: '' })
    for (const plain of [
      'Hello',
      'About <task-note> marks in general',
      '<task-note>\nnever closed',
      '<task-note>\nclosed</task-note> on the same line',
      `<task-note>\n${NOTE}\n</task-note>and more`
    ]) {
      expect(splitTaskNote(plain)).toEqual({ text: plain })
    }
  })

  it('shows the note apart from my message, when sent and when read back later', () => {
    const [sent] = [
      { type: 'created', id: 't', workspaceId: 'main', cwd: CWD, title: 'Demo' } as Action,
      { type: 'userMessage', id: 't', text: 'Go', images: [], note: NOTE } as Action,
      { type: 'userMessage', id: 't', text: 'Next', images: [] } as Action
    ].reduce(reducer, [])
    expect(sent.items).toEqual([
      { kind: 'user', text: 'Go', images: [], pastImages: 0, note: NOTE },
      { kind: 'user', text: 'Next', images: [], pastImages: 0 }
    ])

    const [reopened] = [
      { type: 'created', id: 't', workspaceId: 'main', cwd: CWD, title: 'Demo' } as Action,
      {
        type: 'history',
        id: 't',
        history: {
          items: [
            { kind: 'user', text: withTaskNote(NOTE, 'Go'), images: 0 },
            { kind: 'user', text: 'Next', images: 1 }
          ],
          omitted: 0
        }
      } as Action
    ].reduce(reducer, [])
    expect(reopened.items.slice(0, 2)).toEqual([
      { kind: 'user', text: 'Go', images: [], pastImages: 0, note: NOTE },
      { kind: 'user', text: 'Next', images: [], pastImages: 1 }
    ])
  })

  it('remembers which task I answered for: never for a new thread, as listed for an older one', () => {
    const threads = [
      {
        type: 'created',
        id: 'new',
        workspaceId: 'main',
        cwd: CWD,
        title: 'New',
        taskId: 'DEMO-7'
      } as Action,
      {
        type: 'listed',
        threads: [
          {
            id: 'old',
            workspaceId: 'main',
            title: 'Old',
            cwd: CWD,
            state: 'idle',
            awake: false,
            taskId: 'DEMO-7',
            stepId: null,
            taskNoteFor: 'DEMO-7',
            lastActivity: 1,
            permissionMode: null,
            model: null,
            unread: false
          }
        ]
      } as Action
    ].reduce(reducer, [])
    expect(threads.map((t) => [t.id, t.taskNoteFor])).toEqual([
      ['new', null],
      ['old', 'DEMO-7']
    ])
    const [answered] = reducer(threads, { type: 'taskNoteAnswered', id: 'new', taskId: 'DEMO-7' })
    expect(answered.taskNoteFor).toBe('DEMO-7')
  })
})

describe('a thread whose session changed outside the app', () => {
  const listed: Action = {
    type: 'listed',
    threads: [
      {
        id: 'old',
        workspaceId: 'main',
        title: 'From the editor',
        cwd: CWD,
        state: 'idle',
        awake: false,
        taskId: null,
        stepId: null,
        taskNoteFor: null,
        lastActivity: 1,
        permissionMode: null,
        model: null,
        unread: false
      }
    ]
  }

  it('is held back with the time of the change, and is not loaded', () => {
    const [thread] = [listed, { type: 'changedOutside', id: 'old', at: 5000 } as Action].reduce(
      reducer,
      []
    )
    expect(thread).toMatchObject({ changedOutside: 5000, loaded: false })
  })

  it('is no longer held back once it is opened, with or without past messages', () => {
    const held = [listed, { type: 'changedOutside', id: 'old', at: 5000 } as Action].reduce(
      reducer,
      []
    )
    const [withHistory] = reducer(held, {
      type: 'history',
      id: 'old',
      history: { omitted: 0, items: [] }
    })
    expect(withHistory).toMatchObject({ loaded: true, changedOutside: undefined })
    const [without] = reducer(held, { type: 'opened', id: 'old' })
    expect(without).toMatchObject({ loaded: true, changedOutside: undefined })
  })
})

describe('the step of a thread (R5)', () => {
  it('is kept when the thread is created on a step, and only with a task', () => {
    const threads = [
      {
        type: 'created',
        id: 'a',
        workspaceId: 'main',
        cwd: CWD,
        title: 'A',
        taskId: 'DEMO-1',
        stepId: 't1.2'
      } as Action,
      {
        type: 'created',
        id: 'b',
        workspaceId: 'main',
        cwd: CWD,
        title: 'B',
        taskId: null,
        stepId: 't1.2'
      } as Action
    ].reduce(reducer, [])
    expect(threads.map((t) => [t.taskId, t.stepId])).toEqual([
      ['DEMO-1', 't1.2'],
      [null, null]
    ])
  })

  it('can change, and is dropped when the thread moves to another task', () => {
    let threads = [
      {
        type: 'created',
        id: 'a',
        workspaceId: 'main',
        cwd: CWD,
        title: 'A',
        taskId: 'DEMO-1',
        stepId: 't1.2'
      } as Action
    ].reduce(reducer, [])
    threads = reducer(threads, { type: 'stepLinked', id: 'a', stepId: 't1.3' })
    expect(threads[0].stepId).toBe('t1.3')
    // Linked again to the same task: nothing changes.
    const same = reducer(threads, { type: 'linked', id: 'a', taskId: 'DEMO-1' })
    expect(same[0]).toBe(threads[0])
    threads = reducer(threads, { type: 'linked', id: 'a', taskId: 'DEMO-2' })
    expect(threads[0]).toMatchObject({ taskId: 'DEMO-2', stepId: null })
  })
})

describe("Claude's todo list", () => {
  const call = (name: string, input: unknown): ThreadEvent => ({
    kind: 'assistant',
    blocks: [{ type: 'tool_use', name, input }],
    fromSubagent: false,
    parentToolUseId: null
  })
  const write = (statuses: string[]): ThreadEvent =>
    call('TodoWrite', {
      todos: statuses.map((status, index) => ({
        content: `Item ${index}`,
        activeForm: `Doing item ${index}`,
        status
      }))
    })

  it('keeps the list TodoWrite wrote last, and not as a tool call in the conversation', () => {
    const thread = threadAfter([
      write(['in_progress', 'pending']),
      write(['completed', 'in_progress'])
    ])
    expect(thread.todos.map((todo) => [todoText(todo), todo.status])).toEqual([
      ['Item 0', 'completed'],
      ['Doing item 1', 'in_progress']
    ])
    expect(thread.items).toEqual([])
  })

  it('builds the list one item at a time with TaskCreate and TaskUpdate', () => {
    const thread = threadAfter([
      call('TaskCreate', { subject: 'Read the notes', description: '', activeForm: 'Reading' }),
      call('TaskCreate', { subject: 'Write it up', description: '' }),
      call('TaskCreate', { subject: 'Not needed', description: '' }),
      call('TaskUpdate', { taskId: '1', status: 'completed' }),
      call('TaskUpdate', { taskId: '2', status: 'in_progress' }),
      call('TaskUpdate', { taskId: '3', status: 'deleted' })
    ])
    expect(thread.todos.map((todo) => [todo.id, todoText(todo), todo.status])).toEqual([
      ['1', 'Read the notes', 'completed'],
      ['2', 'Write it up', 'in_progress']
    ])
    expect(thread.items).toEqual([])
  })

  it('reads nothing from a call it cannot use, and skips items it cannot read', () => {
    expect(todosAfter([], 'TodoWrite', { other: 1 })).toBeUndefined()
    expect(todosAfter([], 'TaskUpdate', { taskId: '9', status: 'completed' })).toBeUndefined()
    expect(
      todosAfter([], 'TodoWrite', {
        todos: [{ content: 'Fine', status: 'pending' }, { status: 'odd' }]
      })
    ).toEqual([{ id: '1', content: 'Fine', activeForm: undefined, status: 'pending' }])
  })
})
