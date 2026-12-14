import { memo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { BoardTask } from '../../shared/types'
import { openTask, setTasksDir, showThread } from './actions'
import { colorOf } from './colors'
import { STATE_LABEL, type ThreadView } from './model'
import { boardOf, colorsOf, frontOf, useApp, useBoard } from './store'
import { TaskView } from './TaskView'
import { TASK_STATUS_LABEL, closedCount, groupTasks, isOpen, mostUrgent } from './tasks-model'
import { StateGlyph } from './ui'
import { buttonClass, stepStyle } from './styles'

/** Above this many steps, a column shows proportions instead of one block per step. */
const MAX_BLOCKS = 24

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
  const { done, total } = task.progress
  return (
    <div className="flex w-[184px] flex-col gap-2">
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
          <span className="truncate">{task.id}</span>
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
          className={`flex h-8 items-center gap-2.5 rounded-[7px] px-2.5 text-left text-[12.5px] ${
            thread.state === 'waiting'
              ? 'border border-need bg-need-soft font-semibold text-need-ink'
              : 'border border-hair bg-card font-medium hover:border-mark'
          }`}
        >
          <StateGlyph state={thread.state} size={8} />
          <span className="min-w-0 flex-1 truncate">{thread.title}</span>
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

  const open = groupTasks(board.tasks, false).flatMap((group) => group.tasks)
  const shown = showClosed ? groupTasks(board.tasks, true).flatMap((group) => group.tasks) : open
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
