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

export type TaskSort = 'status' | 'updated' | 'created' | 'title' | 'progress'

export const TASK_SORT_LABEL: Record<TaskSort, string> = {
  status: 'Status',
  updated: 'Last change',
  created: 'Opened',
  title: 'Name',
  progress: 'Progress'
}

/**
 * Tasks in the order asked for. Each order has a natural direction (newest
 * first, A to Z, most done first, by status); `reversed` flips it. A task
 * without the date being sorted on always goes last. Ties go by title.
 */
export function sortTasks(tasks: BoardTask[], by: TaskSort, reversed = false): BoardTask[] {
  const flip = reversed ? -1 : 1
  const byTitle = (a: BoardTask, b: BoardTask): number => a.title.localeCompare(b.title)
  const byDate =
    (key: 'updated' | 'created') =>
    (a: BoardTask, b: BoardTask): number => {
      const x = a[key]
      const y = b[key]
      if (!x || !y) return (x ? 0 : 1) - (y ? 0 : 1)
      return flip * y.localeCompare(x)
    }
  const share = (task: BoardTask): number =>
    task.progress.total === 0
      ? task.status === 'done'
        ? 1
        : 0
      : task.progress.done / task.progress.total
  const compare: Record<TaskSort, (a: BoardTask, b: BoardTask) => number> = {
    status: (a, b) =>
      flip * (ORDER.indexOf(a.status) - ORDER.indexOf(b.status)) || byDate('updated')(a, b) * flip,
    updated: byDate('updated'),
    created: byDate('created'),
    title: (a, b) => flip * byTitle(a, b),
    progress: (a, b) => flip * (share(b) - share(a))
  }
  return [...tasks].sort((a, b) => compare[by](a, b) || byTitle(a, b))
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
  stepId?: string | null
}

/** The threads of a task, or of one of its steps when `stepId` is given. */
export function threadsOf<T extends LinkedThread>(
  task: BoardTask,
  threads: T[],
  stepId: string | null = null
): T[] {
  return threads.filter(
    (thread) => thread.taskId === task.id && (stepId === null || thread.stepId === stepId)
  )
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

/**
 * The task of a thread that Claude was not told about, and that I was not
 * asked about yet. Undefined when the thread has no task, when I already
 * answered for that task, or when the task is not on the board: there is
 * nothing to say about a task the app cannot read.
 */
export function taskToTell(
  thread: { taskId: string | null; taskNoteFor: string | null },
  tasks: BoardTask[]
): BoardTask | undefined {
  if (thread.taskId === null || thread.taskId === thread.taskNoteFor) return undefined
  return tasks.find((task) => task.id === thread.taskId)
}

/**
 * What Claude is told about a thread's task: which task, and where its files
 * are. Facts only. It asks Claude for nothing.
 */
export function taskNote(task: BoardTask, stepId: string | null = null): string {
  const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()
  const title = oneLine(task.title)
  // A title that already carries the id does not need it said twice.
  const id = title.includes(task.id) ? '' : `, id ${task.id}`
  // A task that is one file (read through a mapping) has the file as its "folder".
  const oneFile = task.entryFile === '.'
  const lines = [
    `This thread is about the task "${title}"${id}.`,
    oneFile ? `It is the file ${task.folder}.` : `Its files are in ${task.folder}.`
  ]
  if (task.entryFile && !oneFile) lines.push(`Its plan is ${task.entryFile}.`)
  if (task.subtasks.length > 0)
    lines.push(
      task.format === 'mapped'
        ? `Its steps are ${task.subtasks.map((s) => s.file).join(', ')}.`
        : 'Its subtasks are in subtasks/.'
    )
  const step = stepId === null ? undefined : task.subtasks.find((s) => s.id === stepId)
  if (step)
    lines.push(
      `This thread is about its step ${step.id}, "${oneLine(step.title)}", in ${step.file}.`
    )
  return lines.join('\n')
}

/**
 * The task a thread without one is probably about: an open task whose id or
 * ticket is written in the thread's name. Used to offer the link, never to make it.
 */
export function suggestTask(
  thread: { title: string; taskId: string | null },
  tasks: BoardTask[]
): BoardTask | undefined {
  if (thread.taskId !== null) return undefined
  const named = (key: string | undefined): boolean => {
    // Two letters would be found in any name.
    if (!key || key.length < 3) return false
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(^|[^A-Za-z0-9])${escaped}($|[^A-Za-z0-9])`, 'i').test(thread.title)
  }
  return groupTasks(tasks, false)
    .flatMap((group) => group.tasks)
    .find((task) => named(task.id) || task.jira.some((ticket) => named(ticketKey(ticket))))
}

/**
 * The link to a ticket: the ticket itself when it is written as a web
 * address, else the workspace's pattern with the id in place of `{id}`.
 * Nothing when neither gives one.
 */
export function ticketLink(ticket: string | undefined, pattern: string | null): string | undefined {
  if (!ticket) return undefined
  if (/^https:\/\/\S+$/.test(ticket)) return ticket
  if (!pattern || !pattern.includes('{id}')) return undefined
  return pattern.split('{id}').join(encodeURIComponent(ticket))
}

/**
 * How a ticket is named on screen: its key ("A8-19470") when it is written
 * as a web address with a key in it, else as it is written.
 */
export function ticketKey(ticket: string): string {
  if (!/^https?:\/\//.test(ticket)) return ticket
  // Only a key that ends the address, as in .../browse/A8-19470: one elsewhere names something else.
  return /\/([A-Z][A-Z0-9]+-\d+)\/?$/.exec(ticket)?.[1] ?? ticket.replace(/^https?:\/\//, '')
}

/** "PR 1454" for a GitHub pull request address, else "PR". */
export function prLabel(url: string): string {
  const number = /\/pull\/(\d+)/.exec(url)?.[1]
  return number ? `PR ${number}` : 'PR'
}
