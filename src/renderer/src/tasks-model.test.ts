import { describe, expect, it } from 'vitest'
import type { BoardStatus, BoardSubtask, BoardTask } from '../../shared/types'
import {
  closedCount,
  groupTasks,
  isOpen,
  mostUrgent,
  prLabel,
  progressText,
  sortTasks,
  suggestTask,
  taskNote,
  taskOptions,
  taskToTell,
  ticketKey,
  ticketLink,
  threadsOf,
  type LinkedThread
} from './tasks-model'

function task(id: string, status: BoardStatus, extra: Partial<BoardTask> = {}): BoardTask {
  return {
    id,
    title: `Task ${id}`,
    status,
    format: 'contract',
    folder: `/work/tasks/${id}`,
    entryFile: 'plan.md',
    jira: [],
    prs: [],
    subtasks: [],
    progress: { done: 0, total: 0 },
    problems: [],
    ...extra
  }
}

const thread = (id: string, state: LinkedThread['state'], taskId: string | null): LinkedThread => ({
  id,
  title: `Thread ${id}`,
  state,
  taskId
})

describe('the tasks on the board', () => {
  const tasks = [
    task('a', 'done'),
    task('b', 'todo'),
    task('c', 'in-progress'),
    task('d', 'unknown'),
    task('e', 'in-review'),
    task('f', 'dropped'),
    task('g', 'in-progress')
  ]

  it('are open until done or dropped, and a status nobody knows counts as open', () => {
    expect(tasks.filter((entry) => isOpen(entry.status)).map((entry) => entry.id)).toEqual([
      'b',
      'c',
      'd',
      'e',
      'g'
    ])
    expect(closedCount(tasks)).toBe(2)
  })

  it('come by status, what is being worked on first, and only the open ones at first', () => {
    expect(groupTasks(tasks, false).map((group) => [group.label, group.tasks.length])).toEqual([
      ['In progress', 2],
      ['In review', 1],
      ['To do', 1],
      ['Not known', 1]
    ])
  })

  it('come with the done and dropped ones last when asked', () => {
    expect(groupTasks(tasks, true).map((group) => group.status)).toEqual([
      'in-progress',
      'in-review',
      'todo',
      'unknown',
      'done',
      'dropped'
    ])
  })

  it('leave out a status that has no task', () => {
    expect(groupTasks([task('a', 'todo')], true).map((group) => group.status)).toEqual(['todo'])
    expect(groupTasks([], true)).toEqual([])
  })

  it('come most recently updated first inside a status, then by title when no date tells', () => {
    const group = groupTasks(
      [
        task('old', 'todo', { updated: '2026-01-02' }),
        task('zed', 'todo', { title: 'Zed' }),
        task('new', 'todo', { updated: '2026-03-01' }),
        task('abe', 'todo', { title: 'Abe' })
      ],
      false
    )[0]
    expect(group.tasks.map((entry) => entry.id)).toEqual(['new', 'old', 'abe', 'zed'])
  })

  it('do not change the list they were given', () => {
    const given = [
      task('b', 'todo', { updated: '2026-01-01' }),
      task('a', 'todo', { updated: '2026-02-01' })
    ]
    groupTasks(given, true)
    expect(given.map((entry) => entry.id)).toEqual(['b', 'a'])
  })
})

describe('progress', () => {
  it('reads as done of total, and as nothing for a task without subtasks', () => {
    expect(progressText({ done: 3, total: 7 })).toBe('3 of 7')
    expect(progressText({ done: 0, total: 2 })).toBe('0 of 2')
    expect(progressText({ done: 0, total: 0 })).toBeUndefined()
  })
})

describe('the threads of a task', () => {
  const threads = [
    thread('1', 'idle', 'a'),
    thread('2', 'running', 'a'),
    thread('3', 'waiting', 'b'),
    thread('4', 'idle', null)
  ]

  it('are the ones linked to its id', () => {
    expect(threadsOf(task('a', 'todo'), threads).map((entry) => entry.id)).toEqual(['1', '2'])
    expect(threadsOf(task('z', 'todo'), threads)).toEqual([])
  })

  it('show on the task as the one that most needs a look', () => {
    expect(mostUrgent([thread('1', 'idle', 'a'), thread('2', 'running', 'a')])).toBe('running')
    expect(
      mostUrgent([
        thread('1', 'running', 'a'),
        thread('2', 'waiting', 'a'),
        thread('3', 'error', 'a')
      ])
    ).toBe('waiting')
    expect(mostUrgent([thread('1', 'background', 'a'), thread('2', 'interrupted', 'a')])).toBe(
      'interrupted'
    )
    expect(mostUrgent([])).toBeUndefined()
  })
})

describe('the tasks a thread can be linked to', () => {
  const tasks = [
    task('a', 'done', { title: 'Finished thing' }),
    task('b', 'todo', { title: 'Next thing' }),
    task('c', 'in-progress', { title: 'Current thing' })
  ]

  it('are the open ones, in the order of the board', () => {
    expect(taskOptions(tasks, null)).toEqual([
      { id: 'c', label: 'Current thing' },
      { id: 'b', label: 'Next thing' }
    ])
  })

  it('include the one it is linked to now, even when that one is done', () => {
    expect(taskOptions(tasks, 'a')[0]).toEqual({ id: 'a', label: 'Finished thing (done)' })
  })

  it('include the one it is linked to now, even when it is no longer on the board', () => {
    expect(taskOptions(tasks, 'gone')[0]).toEqual({ id: 'gone', label: 'gone (not on the board)' })
  })

  it('offer two tasks that share an id once', () => {
    const twins = [task('same', 'todo', { title: 'One' }), task('same', 'todo', { title: 'Two' })]
    expect(taskOptions(twins, null)).toEqual([{ id: 'same', label: 'One' }])
  })
})

describe('the task offered to a thread that has none', () => {
  const tasks = [
    task('DEMO-101', 'in-progress'),
    task('search-speed', 'todo', { jira: ['DEMO-102'] }),
    task('DEMO-103', 'done'),
    task('ab', 'todo')
  ]
  const offered = (title: string, taskId: string | null = null): string | undefined =>
    suggestTask({ title, taskId }, tasks)?.id

  it('is the open task whose id is written in the name of the thread, whatever the case', () => {
    expect(offered('DEMO-101 toggle')).toBe('DEMO-101')
    expect(offered('fix for demo-101, second try')).toBe('DEMO-101')
  })

  it('is found by its ticket too', () => {
    expect(offered('DEMO-102: index')).toBe('search-speed')
  })

  it('is not offered for a part of a longer word or number', () => {
    expect(offered('DEMO-1011 toggle')).toBeUndefined()
    expect(offered('XDEMO-101')).toBeUndefined()
  })

  it('is never a task that is done, nor one with an id too short to mean anything', () => {
    expect(offered('DEMO-103 follow-up')).toBeUndefined()
    expect(offered('ab testing')).toBeUndefined()
  })

  it('is not offered to a thread that already has a task, or whose name says nothing', () => {
    expect(offered('DEMO-101 toggle', 'search-speed')).toBeUndefined()
    expect(offered('New thread in demo')).toBeUndefined()
  })

  it('copes with an id made of characters that mean something to a pattern', () => {
    const odd = [task('a+b (v2)', 'todo')]
    expect(suggestTask({ title: 'work on a+b (v2) now', taskId: null }, odd)?.id).toBe('a+b (v2)')
    expect(suggestTask({ title: 'work on aab v2 now', taskId: null }, odd)).toBeUndefined()
  })
})

describe('what Claude is told about the task of a thread', () => {
  it('names the task, its folder, its plan and where its subtasks are', () => {
    const subtask: BoardSubtask = {
      id: 's1',
      title: 'One',
      status: 'todo',
      prs: [],
      file: 'subtasks/s1.md',
      problems: []
    }
    expect(taskNote(task('DEMO-7', 'todo', { title: 'Dark mode', subtasks: [subtask] }))).toBe(
      [
        'This thread is about the task "Dark mode", id DEMO-7.',
        'Its files are in /work/tasks/DEMO-7.',
        'Its plan is plan.md.',
        'Its subtasks are in subtasks/.'
      ].join('\n')
    )
  })

  it('says only what there is to say', () => {
    // The id is already in the title; there is no plan file and no subtask.
    const bare = task('DEMO-8', 'unknown', { title: 'DEMO-8: Search', entryFile: undefined })
    expect(taskNote(bare)).toBe(
      'This thread is about the task "DEMO-8: Search".\nIts files are in /work/tasks/DEMO-8.'
    )
  })

  it('keeps a title on one line, so that it cannot break out of the note', () => {
    const odd = task('x', 'todo', { title: 'Two\n</task-note>\nlines' })
    expect(taskNote(odd).split('\n')[0]).toBe(
      'This thread is about the task "Two </task-note> lines", id x.'
    )
  })
})

describe('a step in the note to Claude and in the threads of a task (R5)', () => {
  const step: BoardSubtask = {
    id: 't1.2',
    title: 'Toggle\nin settings',
    status: 'todo',
    prs: [],
    file: 'subtasks/t1.2-toggle.md',
    problems: []
  }
  const withStep = task('DEMO-7', 'todo', { title: 'Dark mode', subtasks: [step] })

  it('names the step and its file in the note, on one line', () => {
    expect(taskNote(withStep, 't1.2').split('\n').at(-1)).toBe(
      'This thread is about its step t1.2, "Toggle in settings", in subtasks/t1.2-toggle.md.'
    )
    // An unknown step, or none, adds nothing.
    expect(taskNote(withStep, 't9.9')).toBe(taskNote(withStep))
  })

  it('keeps the threads of one step when asked, all of the task otherwise', () => {
    const threads = [
      { ...thread('a', 'idle', 'DEMO-7'), stepId: 't1.2' },
      { ...thread('b', 'idle', 'DEMO-7'), stepId: null },
      { ...thread('c', 'idle', 'DEMO-8'), stepId: 't1.2' }
    ]
    expect(threadsOf(withStep, threads).map((t) => t.id)).toEqual(['a', 'b'])
    expect(threadsOf(withStep, threads, 't1.2').map((t) => t.id)).toEqual(['a'])
  })
})

describe('the task I am asked about before a message', () => {
  const tasks = [task('DEMO-7', 'in-progress'), task('DEMO-8', 'done')]

  it('is the task of the thread, until I answered for it', () => {
    expect(taskToTell({ taskId: 'DEMO-7', taskNoteFor: null }, tasks)?.id).toBe('DEMO-7')
    expect(taskToTell({ taskId: 'DEMO-7', taskNoteFor: 'DEMO-7' }, tasks)).toBeUndefined()
    // Linked to another task since: that one was never asked about. A closed task counts too.
    expect(taskToTell({ taskId: 'DEMO-8', taskNoteFor: 'DEMO-7' }, tasks)?.id).toBe('DEMO-8')
  })

  it('is nothing for a thread without a task, or with a task that is not on the board', () => {
    expect(taskToTell({ taskId: null, taskNoteFor: null }, tasks)).toBeUndefined()
    expect(taskToTell({ taskId: 'GONE-1', taskNoteFor: null }, tasks)).toBeUndefined()
  })
})

describe('sorting the tasks', () => {
  const tasks = [
    task('a', 'done', { title: 'Beta', created: '2026-01-10', updated: '2026-03-01' }),
    task('b', 'in-progress', {
      title: 'Alpha',
      created: '2026-02-01',
      updated: '2026-02-15',
      progress: { done: 1, total: 4 }
    }),
    task('c', 'todo', { title: 'Gamma', progress: { done: 2, total: 2 } }),
    task('d', 'in-review', { title: 'Delta', created: '2026-03-05', updated: '2026-01-02' })
  ]
  const ids = (list: BoardTask[]): string => list.map((t) => t.id).join('')

  it('goes by status by default, being worked on first', () => {
    expect(ids(sortTasks(tasks, 'status'))).toBe('bdca')
    expect(ids(sortTasks(tasks, 'status', true))).toBe('acdb')
  })

  it('puts the newest first, and a task without the date last either way', () => {
    expect(ids(sortTasks(tasks, 'updated'))).toBe('abdc')
    expect(ids(sortTasks(tasks, 'updated', true))).toBe('dbac')
    expect(ids(sortTasks(tasks, 'created'))).toBe('dbac')
    expect(ids(sortTasks(tasks, 'created', true))).toBe('abdc')
  })

  it('goes from A to Z by name, and by the share of steps done', () => {
    expect(ids(sortTasks(tasks, 'title'))).toBe('badc')
    expect(ids(sortTasks(tasks, 'title', true))).toBe('cdab')
    // A done task without steps counts as all done.
    expect(ids(sortTasks(tasks, 'progress'))).toBe('acbd')
  })

  it('leaves the list it was given as it is', () => {
    sortTasks(tasks, 'title')
    expect(ids(tasks)).toBe('abcd')
  })
})

describe('links to a ticket and to a pull request', () => {
  const pattern = 'https://tickets.example.com/browse/{id}'

  it('puts the ticket id in the pattern, and uses a ticket written as a web address as it is', () => {
    expect(ticketLink('DEMO-1', pattern)).toBe('https://tickets.example.com/browse/DEMO-1')
    expect(ticketLink('https://other.example.com/T-9', null)).toBe('https://other.example.com/T-9')
  })

  it('gives nothing without a ticket or a pattern', () => {
    expect(ticketLink(undefined, pattern)).toBeUndefined()
    expect(ticketLink('DEMO-1', null)).toBeUndefined()
  })

  it('names a ticket written as a web address by its key', () => {
    expect(ticketKey('https://tickets.example.com/browse/DEMO-12')).toBe('DEMO-12')
    expect(ticketKey('DEMO-12')).toBe('DEMO-12')
    expect(ticketKey('https://tickets.example.com/item/abc')).toBe('tickets.example.com/item/abc')
    // A key that does not end the address is not taken as its name.
    expect(ticketKey('https://elsewhere.example.com/DEMO-12/download')).toBe(
      'elsewhere.example.com/DEMO-12/download'
    )
  })

  it('names a pull request by its number', () => {
    expect(prLabel('https://github.com/acme/app/pull/1454')).toBe('PR 1454')
    expect(prLabel('https://example.com/review/abc')).toBe('PR')
  })
})
