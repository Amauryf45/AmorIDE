import { memo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { BoardTask } from '../../shared/types'
import { openTask, setTasksDir, showThread, reloadBoard } from './actions'
import { colorOf } from './colors'
import { STATE_LABEL, type ThreadView } from './model'
import { boardOf, colorsOf, frontOf, ticketUrlOf, useApp, useBoard } from './store'
import { TaskView } from './TaskView'
import {
  TASK_SORT_LABEL,
  TASK_STATUS_LABEL,
  closedCount,
  isOpen,
  mostUrgent,
  sortTasks,
  ticketKey,
  ticketLink,
  type TaskSort
} from './tasks-model'
import { NewReply } from './Dock'
import { JiraIcon, StateGlyph, RetryButton } from './ui'
import { buttonClass, stepStyle } from './styles'

/** Above this many steps, a column shows proportions instead of one block per step. */
const MAX_BLOCKS = 24

const SORT_KEY = 'amoride.taskSort'
const SORTS = Object.keys(TASK_SORT_LABEL) as TaskSort[]

/** The order last chosen, kept in this window's storage: a convenience, so a failure just gives the default. */
function savedSort(): { by: TaskSort; reversed: boolean } {
  try {
    const saved = JSON.parse(localStorage.getItem(SORT_KEY) ?? 'null') as {
      by?: unknown
      reversed?: unknown
    } | null
    if (saved && SORTS.includes(saved.by as TaskSort))
      return { by: saved.by as TaskSort, reversed: saved.reversed === true }
  } catch {
    // No storage, or something unreadable in it: the default order.
  }
  return { by: 'status', reversed: false }
}

/** How the columns are ordered. Clicking the chosen order again turns it around. */
function SortControl({
  sort,
  onChange
}: {
  sort: { by: TaskSort; reversed: boolean }
  onChange: (sort: { by: TaskSort; reversed: boolean }) => void
}): React.JSX.Element {
  return (
    <div
      role="group"
      aria-label="Sort the tasks"
      className="flex items-center gap-1 text-[12.5px] text-quiet"
    >
      <span className="mr-1">Sort by</span>
      <div className="flex rounded-lg border border-hair bg-side p-0.5">
        {SORTS.map((by) => {
          const on = sort.by === by
          return (
            <button
              key={by}
              type="button"
              aria-pressed={on}
              title={on ? 'Click again to reverse the order' : undefined}
              onClick={() => onChange({ by, reversed: on ? !sort.reversed : false })}
              data-testid="task-sort"
              data-sort={by}
              data-reversed={on ? sort.reversed : undefined}
              className={`flex h-7 items-center gap-1 rounded-md px-2.5 ${
                on ? 'bg-card font-semibold text-ink shadow-card' : 'hover:text-ink'
              }`}
            >
              {TASK_SORT_LABEL[by]}
              {on && (
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  style={{ transform: sort.reversed ? 'rotate(180deg)' : undefined }}
                >
                  <path d="M12 5v14M6 13l6 6 6-6" />
                </svg>
              )}
              {on && <span className="sr-only-text">{sort.reversed ? ', reversed' : ''}</span>}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** The form that says where the tasks are. */
export function FolderForm({
  initial,
  onDone
}: {
  initial: string
  onDone?: () => void
}): React.JSX.Element {
  const [draft, setDraft] = useState(initial)
  const [note, setNote] = useState<string>()
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        setNote(undefined)
        setTasksDir(draft.trim()).then(
          () => onDone?.(),
          (error: unknown) => setNote(error instanceof Error ? error.message : String(error))
        )
      }}
    >
      <label htmlFor="tasks-folder" className="text-[12px] font-semibold text-quiet">
        Tasks folder
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id="tasks-folder"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          spellCheck={false}
          placeholder="/Users/you/notes/tasks"
          data-testid="tasks-folder-input"
          className="h-9 min-w-[320px] flex-1 rounded-lg border border-mark bg-card px-3 font-mono text-[12.5px]"
        />
        <button
          type="button"
          className={buttonClass()}
          onClick={() => void window.api.pickFolder().then((picked) => picked && setDraft(picked))}
        >
          Browse
        </button>
        <button
          type="submit"
          className={buttonClass('primary')}
          disabled={!draft.trim()}
          data-testid="tasks-folder-use"
        >
          Use this folder
        </button>
        {onDone && (
          <button type="button" className={buttonClass('ghost')} onClick={onDone}>
            Cancel
          </button>
        )}
      </div>
      {note && <p className="text-[13px] text-err">{note}</p>}
    </form>
  )
}

/** The blocks of a task's steps, first step at the bottom. */
export function StepBlocks({
  task,
  color,
  height
}: {
  task: BoardTask
  color: string
  height: number
}): React.JSX.Element {
  const steps = task.subtasks
  if (steps.length === 0) {
    // A task without steps is one block in its own status, like a single step.
    return (
      <span
        aria-hidden="true"
        className="flex flex-col gap-1 rounded-md bg-track p-1"
        style={{ height }}
      >
        <span
          data-testid="task-single-block"
          data-status={task.status}
          className="anim-grow flex-1"
          style={stepStyle(color, task.status)}
        />
        <span className="px-1 pb-0.5 text-[11px] text-quiet">No steps</span>
      </span>
    )
  }
  if (steps.length > MAX_BLOCKS) {
    // Too many to draw one by one: the share of each status, done at the bottom.
    const order = ['done', 'in-review', 'in-progress', 'todo', 'unknown', 'dropped'] as const
    return (
      <span
        aria-hidden="true"
        className="flex flex-col-reverse gap-[3px] rounded-md bg-track p-1"
        style={{ height }}
      >
        {order.map((status) => {
          const count = steps.filter((s) => s.status === status).length
          return count === 0 ? null : (
            <span
              key={status}
              className="anim-grow"
              style={{ ...stepStyle(color, status), flex: count }}
            />
          )
        })}
      </span>
    )
  }
  return (
    <span
      aria-hidden="true"
      className="flex flex-col-reverse gap-[3px] rounded-md bg-track p-1"
      style={{ height }}
    >
      {steps.map((step, index) => (
        <span
          key={step.file}
          className="anim-grow flex-1"
          style={{ ...stepStyle(color, step.status), animationDelay: `${index * 50}ms` }}
        />
      ))}
    </span>
  )
}

/** The badge of a task for its threads: only when one needs me, works, or stopped. */
function ThreadsBadge({ threads }: { threads: ThreadView[] }): React.JSX.Element | null {
  const urgent = mostUrgent(threads)
  if (urgent === 'waiting') {
    return (
      <span
        data-testid="task-column-state"
        className="inline-flex items-center gap-1.5 rounded bg-need-soft px-1.5 font-sans text-[11.5px] font-bold text-need-ink"
      >
        <StateGlyph state="waiting" size={7} />
        Needs you
      </span>
    )
  }
  if (threads.some((t) => t.unread)) {
    return (
      <span data-testid="task-column-state" className="font-sans">
        <NewReply />
      </span>
    )
  }
  if (urgent === 'running' || urgent === 'background' || urgent === 'error') {
    return (
      <span
        data-testid="task-column-state"
        className={`inline-flex items-center gap-1.5 font-sans text-[11.5px] font-semibold ${urgent === 'error' ? 'text-err' : 'text-ink'}`}
      >
        <StateGlyph state={urgent} size={7} />
        {urgent === 'error' ? 'Stopped' : 'Working'}
      </span>
    )
  }
  return null
}

const TaskColumn = memo(function TaskColumn({ task }: { task: BoardTask }): React.JSX.Element {
  const color = useApp((s) => colorOf(task.id, colorsOf(s)))
  const threads = useApp(
    useShallow((s) =>
      s.threads.filter((t) => t.workspaceId === s.workspaceId && t.taskId === task.id)
    )
  )
  const needs = threads.some((t) => t.state === 'waiting')
  const pattern = useApp(ticketUrlOf)
  const first = task.jira[0]
  const firstKey = first === undefined ? undefined : ticketKey(first)
  const ticket = ticketLink(first, pattern)
  const { done, total } = task.progress
  return (
    <div className="relative flex w-[184px] flex-col gap-2">
      {/* The first ticket opens in the browser; the rest of the card opens the task, where all are listed. */}
      {ticket && (
        <a
          href={ticket}
          target="_blank"
          rel="noreferrer"
          title={
            task.jira.length > 1
              ? `Opens ${ticket}. All tickets: ${task.jira.map(ticketKey).join(', ')}`
              : `Opens ${ticket}`
          }
          data-testid="task-ticket"
          className="absolute left-[15px] top-[15px] z-[1] inline-flex h-[18px] max-w-[110px] items-center gap-1 rounded px-1 -ml-1 font-mono text-[11px] text-quiet hover:bg-track hover:text-ink"
        >
          <JiraIcon size={11} />
          <span className="truncate">{firstKey}</span>
          {task.jira.length > 1 && (
            <span className="flex-none text-quiet">+{task.jira.length - 1}</span>
          )}
        </a>
      )}
      <button
        type="button"
        onClick={() => openTask(task.folder)}
        data-testid="task-column"
        data-status={task.status}
        data-task={task.id}
        aria-label={`${task.title}. ${total > 0 ? `${done} of ${total} steps done.` : TASK_STATUS_LABEL[task.status]}`}
        className={`lift flex flex-col gap-2.5 rounded-[10px] bg-card p-3.5 text-left ${
          needs
            ? 'border-[1.5px] border-need shadow-[0_0_0_3px_var(--need-soft)]'
            : 'border border-hair shadow-card'
        } ${isOpen(task.status) ? '' : 'opacity-70'}`}
      >
        <span className="flex min-h-[18px] items-center justify-between gap-2 font-mono text-[11px] text-quiet">
          <span className={`truncate ${ticket ? 'invisible' : ''}`}>{task.id}</span>
          <ThreadsBadge threads={threads} />
        </span>
        {total > 0 ? (
          <span
            data-testid="task-progress"
            className="text-[46px] font-semibold leading-none tracking-[-0.05em]"
          >
            {done}
            <span className="text-[20px] font-medium tracking-[-0.02em] text-quiet">
              {' '}
              / {total}
            </span>
          </span>
        ) : (
          <span className="text-[22px] font-semibold leading-[46px] tracking-[-0.03em]">
            {TASK_STATUS_LABEL[task.status]}
          </span>
        )}
        <StepBlocks task={task} color={color} height={300} />
        <span className="flex flex-col gap-0.5">
          <span className="task-title text-[14px] font-semibold leading-[1.3] tracking-[-0.01em]">
            {task.title}
          </span>
          <span className="text-[12px] text-quiet">
            {TASK_STATUS_LABEL[task.status]}
            {task.problems.length > 0 && <span className="text-err"> · Not fully read</span>}
          </span>
          {/* A status written as free text (a project's README): shown as written. */}
          {task.statusText && task.statusText.toLowerCase() !== task.status.replace('-', ' ') && (
            <span
              className="line-clamp-3 text-[11.5px] leading-[1.4] text-quiet"
              title={task.statusText}
              data-testid="task-status-text"
            >
              {task.statusText}
            </span>
          )}
        </span>
      </button>
      {threads.map((thread) => (
        <button
          key={thread.id}
          type="button"
          title="Open this thread"
          onClick={() => showThread(thread.id)}
          data-testid="column-thread"
          data-state={thread.state}
          data-unread={thread.unread || undefined}
          className={`flex h-8 items-center gap-2.5 rounded-[7px] px-2.5 text-left text-[12.5px] ${
            thread.state === 'waiting'
              ? 'border border-need bg-need-soft font-semibold text-need-ink'
              : 'border border-hair bg-card font-medium hover:border-mark'
          }`}
        >
          <StateGlyph state={thread.state} size={8} />
          <span className={`min-w-0 flex-1 truncate ${thread.unread ? 'font-bold' : ''}`}>
            {thread.title}
          </span>
          {thread.unread && thread.state !== 'waiting' && (
            <span
              title="New reply"
              data-testid="column-thread-unread"
              className="size-2 flex-none rounded-full bg-ink"
            />
          )}
          <span className="sr-only-text">{STATE_LABEL[thread.state]}</span>
        </button>
      ))}
    </div>
  )
})

/** The centre of the window: one column per task, and the task opened from it. */
export function Dashboard(): React.JSX.Element {
  const board = useBoard()
  const home = useApp((s) => s.home)
  const changingFolder = useApp((s) => s.changingFolder)
  const taskOpen = useApp(
    (s) =>
      frontOf(s).task !== undefined && boardOf(s).tasks.some((t) => t.folder === frontOf(s).task)
  )
  const summary = useApp(
    useShallow((s) => {
      const threads = s.threads.filter((t) => t.workspaceId === s.workspaceId)
      return [
        threads.filter((t) => t.state === 'waiting').length,
        threads.filter((t) => t.state === 'running' || t.state === 'background').length
      ]
    })
  )
  const [showClosed, setShowClosed] = useState(false)
  const [sort, setSortState] = useState(savedSort)
  const setSort = (next: { by: TaskSort; reversed: boolean }): void => {
    setSortState(next)
    try {
      localStorage.setItem(SORT_KEY, JSON.stringify(next))
    } catch {
      // Not kept: the order still applies until the window closes.
    }
  }

  if (board.dir === null) {
    return (
      <main data-testid="board" className="flex-1 overflow-auto px-10 py-14">
        <div className="flex max-w-[640px] flex-col gap-5">
          <h1 className="m-0 text-[44px] font-semibold leading-[1.05] tracking-[-0.045em]">
            Where are your tasks?
          </h1>
          <p className="m-0 text-[15px] leading-[1.6] text-quiet">
            Choose the folder your tasks are in. Each task is a folder with a{' '}
            <code className="font-mono text-ink">plan.md</code>, and its steps are the files under{' '}
            <code className="font-mono text-ink">subtasks/</code>. The files are only read, never
            changed.
          </p>
          <FolderForm initial="" />
        </div>
      </main>
    )
  }

  const open = sortTasks(
    board.tasks.filter((t) => isOpen(t.status)),
    sort.by,
    sort.reversed
  )
  // Closed tasks come after the open ones, in the same order: by last change, that is when they closed.
  const shown = showClosed
    ? [
        ...open,
        ...sortTasks(
          board.tasks.filter((t) => !isOpen(t.status)),
          sort.by,
          sort.reversed
        )
      ]
    : open
  const closed = closedCount(board.tasks)
  const steps = open.reduce((sum, t) => sum + t.progress.total, 0)
  const stepsDone = open.reduce((sum, t) => sum + t.progress.done, 0)
  const [needs, working] = summary
  const facts = [
    steps > 0 ? `${stepsDone} of ${steps} steps done` : undefined,
    needs > 0 ? `${needs} ${needs === 1 ? 'thread needs' : 'threads need'} you` : undefined,
    working > 0 ? `${working} working` : undefined
  ].filter(Boolean)

  return (
    <main data-testid="board" className="relative min-w-0 flex-1">
      <div className="absolute inset-0 flex flex-col gap-6 overflow-auto px-10 py-7">
        <div className="flex flex-wrap items-end gap-x-5 gap-y-2">
          <div className="flex flex-col gap-1.5">
            <h1 className="m-0 text-[48px] font-semibold leading-none tracking-[-0.045em]">
              {open.length === 0
                ? 'No open task'
                : `${open.length} open ${open.length === 1 ? 'task' : 'tasks'}`}
            </h1>
            <p className="m-0 text-[14px] text-quiet">
              {facts.length > 0 ? facts.join(' · ') : 'Nothing running'}
              <span className="font-mono text-[12px]">
                {' '}
                ·{' '}
                {board.dir.startsWith(`${home}/`) ? `~${board.dir.slice(home.length)}` : board.dir}
              </span>
            </p>
          </div>
          <span className="flex-1" />
          {board.tasks.length > 1 && <SortControl sort={sort} onChange={setSort} />}
        </div>

        {changingFolder && (
          <div className="max-w-[760px] rounded-[10px] border border-hair bg-side p-4">
            <FolderForm
              initial={board.dir}
              onDone={() => useApp.setState({ changingFolder: false })}
            />
          </div>
        )}

        {board.error && (
          <p
            data-testid="board-error"
            className="m-0 rounded-lg border border-err bg-err-soft px-4 py-3 text-[13.5px] text-err"
          >
            {board.error}
            <RetryButton onRetry={() => void reloadBoard()} testid="board-retry" />
          </p>
        )}
        {!board.error && board.tasks.length === 0 && (
          <p className="m-0 text-quiet">This folder has no task folder in it.</p>
        )}
        {!board.error && board.tasks.length > 0 && open.length === 0 && !showClosed && (
          <p className="m-0 text-quiet">All {closed} tasks are done or dropped.</p>
        )}

        <div className="flex flex-wrap items-start gap-5">
          {shown.map((task) => (
            <TaskColumn key={task.folder} task={task} />
          ))}
        </div>

        {/* Like "load more": the closed tasks come after the open ones, when asked. */}
        {closed > 0 && (
          <button
            type="button"
            aria-pressed={showClosed}
            onClick={() => setShowClosed(!showClosed)}
            data-testid="show-closed"
            className="flex h-11 w-full flex-none items-center justify-center gap-2 rounded-[10px] border border-dashed border-mark text-[13px] text-quiet hover:border-mark hover:text-ink"
          >
            {showClosed ? `Hide the ${closed} done or dropped` : `Show ${closed} done or dropped`}
          </button>
        )}
      </div>
      {taskOpen && <TaskView />}
    </main>
  )
}
