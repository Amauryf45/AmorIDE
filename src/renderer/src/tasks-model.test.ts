import { describe, expect, it } from 'vitest'
import type { BoardStatus, BoardTask } from '../../shared/types'
import {
  closedCount,
  groupTasks,
  isOpen,
  mostUrgent,
  progressText,
  taskOptions,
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
