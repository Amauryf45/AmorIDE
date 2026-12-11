// What the task board shows and in which order. Pure functions: no React, no IPC.

import type { BoardStatus, BoardTask, ThreadState } from '../../shared/types'

export const TASK_STATUS_LABEL: Record<BoardStatus, string> = {
  'in-progress': 'In progress',
  'in-review': 'In review',
  todo: 'To do',
  unknown: 'Not known',
  done: 'Done',
  dropped: 'Dropped'
}

/** What is being worked on first, what is finished last. */
const ORDER: BoardStatus[] = ['in-progress', 'in-review', 'todo', 'unknown', 'done', 'dropped']

/** A task is open until it is done or dropped. One whose status is not known counts as open. */
export function isOpen(status: BoardStatus): boolean {
  return status !== 'done' && status !== 'dropped'
}

export interface TaskGroup {
  status: BoardStatus
  label: string
  tasks: BoardTask[]
}

/**
 * The tasks by status, groups with nothing in them left out. Inside a group
 * the most recently updated comes first; tasks with no date come last, by title.
 */
export function groupTasks(tasks: BoardTask[], showClosed: boolean): TaskGroup[] {
  const recentFirst = (a: BoardTask, b: BoardTask): number =>
    (b.updated ?? '').localeCompare(a.updated ?? '') || a.title.localeCompare(b.title)
  return ORDER.filter((status) => showClosed || isOpen(status))
    .map((status) => ({
      status,
      label: TASK_STATUS_LABEL[status],
      tasks: tasks.filter((task) => task.status === status).sort(recentFirst)
    }))
    .filter((group) => group.tasks.length > 0)
}

export function closedCount(tasks: BoardTask[]): number {
  return tasks.filter((task) => !isOpen(task.status)).length
}

/** "3 of 7", or nothing for a task without subtasks. */
export function progressText(progress: BoardTask['progress']): string | undefined {
  return progress.total === 0 ? undefined : `${progress.done} of ${progress.total}`
}

/** What a thread must have to be shown beside a task. */
export interface LinkedThread {
  id: string
  title: string
  state: ThreadState
  taskId: string | null
}

export function threadsOf<T extends LinkedThread>(task: BoardTask, threads: T[]): T[] {
  return threads.filter((thread) => thread.taskId === task.id)
}

/** The states of threads, the one that most needs a look first. */
const URGENCY: ThreadState[] = ['waiting', 'error', 'interrupted', 'running', 'background', 'idle']

/** The state to show on a task for its threads: the one that most needs a look. */
export function mostUrgent(threads: LinkedThread[]): ThreadState | undefined {
  return URGENCY.find((state) => threads.some((thread) => thread.state === state))
}

export interface TaskOption {
  id: string
  label: string
}

/**
 * The tasks a thread can be linked to: the open ones, and the one it is linked
 * to now even when that one is closed or no longer on the board.
 */
export function taskOptions(tasks: BoardTask[], linkedId: string | null): TaskOption[] {
  const options = groupTasks(tasks, false)
    .flatMap((group) => group.tasks)
    .map((task) => ({ id: task.id, label: task.title }))
  if (linkedId !== null && !options.some((option) => option.id === linkedId)) {
    const linked = tasks.find((task) => task.id === linkedId)
    options.unshift({
      id: linkedId,
      label: linked
        ? `${linked.title} (${TASK_STATUS_LABEL[linked.status].toLowerCase()})`
        : `${linkedId} (not on the board)`
    })
  }
  // Two tasks with the same id are one choice: a link cannot tell them apart.
  return options.filter((option, index) => options.findIndex((o) => o.id === option.id) === index)
}
