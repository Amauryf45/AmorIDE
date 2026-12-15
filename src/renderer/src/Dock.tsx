import { memo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  backToBoard,
  nextNeedsYou,
  openNewThread,
  selectStep,
  setShowAll,
  showSessions,
  showThread
} from './actions'
import { colorOf } from './colors'
import { STATE_LABEL, ago } from './model'
import { boardOf, colorsOf, frontOf, useApp } from './store'
import { Kbd, PlusIcon, StateGlyph, Swatch } from './ui'

/** What the dock shows: every thread, or those of the open task, or of its selected step. */
function useScope(): { taskId?: string; step?: string; filtered: boolean } {
  return useApp(
    useShallow((s) => {
      const front = frontOf(s)
      const task = boardOf(s).tasks.find((t) => t.folder === front.task)
      if (!task || front.showAll) return { filtered: false }
      return { taskId: task.id, step: front.step, filtered: true }
    })
  )
}

/** Claude finished and answered while the thread was not open. */
export function NewReply(): React.JSX.Element {
  return (
    <span
      data-testid="new-reply"
      className="inline-flex items-center gap-1 rounded bg-ink px-1.5 text-[11px] font-semibold leading-[18px] text-bg"
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-bg" />
      New reply
    </span>
  )
}

/** One thread of the dock. Re-renders only when what it shows changes. */
const ThreadRow = memo(function ThreadRow({ id }: { id: string }): React.JSX.Element | null {
  const row = useApp(
    useShallow((s) => {
      const t = s.threads.find((thread) => thread.id === id)
      if (!t) return undefined
      return {
        title: t.title,
        state: t.state,
        unread: t.unread === true && t.state !== 'waiting',
        taskId: t.taskId,
        stepId: t.stepId,
        lastActivity: t.lastActivity,
        color: t.taskId ? colorOf(t.taskId, colorsOf(s)) : undefined,
        open: frontOf(s).thread === id
      }
    })
  )
  const now = useApp((s) => s.now)
  if (!row) return null
  const need = row.state === 'waiting'
  return (
    <button
      type="button"
      onClick={() => showThread(id)}
      data-testid="thread-row"
      data-thread-id={id}
      data-state={row.state}
      data-unread={row.unread || undefined}
      aria-current={row.open ? 'true' : undefined}
      className={`flex w-full gap-2.5 rounded-lg px-3 py-2.5 text-left shadow-card ${
        need ? 'border border-need bg-need-soft' : 'border border-hair bg-card hover:border-mark'
      }`}
    >
      <Swatch color={row.color} className="mt-[5px]" />
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="thread-title truncate text-[13.5px] font-semibold tracking-[-0.01em]">
          {row.title}
        </span>
        <span
          className={`flex items-center gap-1.5 text-[12px] ${need ? 'text-need-ink' : 'text-quiet'}`}
        >
          {row.unread ? (
            <NewReply />
          ) : (
            <>
              <StateGlyph state={row.state} size={8} />
              {STATE_LABEL[row.state]}
            </>
          )}
          {row.lastActivity > 0 && (
            <span className="ml-auto text-quiet" data-testid="thread-row-ago">
              {ago(row.lastActivity, now)}
            </span>
          )}
        </span>
        <span
          className="truncate font-mono text-[11px] text-quiet"
          data-testid={row.taskId ? 'thread-row-task' : undefined}
        >
          {row.taskId ? `${row.taskId}${row.stepId ? ` › ${row.stepId}` : ''}` : 'No task'}
        </span>
      </span>
    </button>
  )
})

/** The threads, on the right. They follow what is selected in the centre. */
export function Dock(): React.JSX.Element {
  const scope = useScope()
  const ids = useApp(
    useShallow((s) =>
      s.threads
        .filter(
          (t) =>
            t.workspaceId === s.workspaceId &&
            (!scope.filtered ||
              (t.taskId === scope.taskId && (scope.step === undefined || t.stepId === scope.step)))
        )
        // The one used last on top. Ties (threads never used in this window) keep their order.
        .sort((a, b) => b.lastActivity - a.lastActivity)
        .map((t) => t.id)
    )
  )
  const total = useApp((s) => s.threads.filter((t) => t.workspaceId === s.workspaceId).length)
  const waiting = useApp(
    (s) => s.threads.filter((t) => t.workspaceId === s.workspaceId && t.state === 'waiting').length
  )
  const unsorted = useApp((s) => s.unsorted?.sessions.length ?? 0)
  const taskColor = useApp((s) => (scope.taskId ? colorOf(scope.taskId, colorsOf(s)) : undefined))
  const hidden = total - ids.length
  const chip =
    'inline-flex h-6 items-center gap-1.5 rounded-[5px] border border-mark bg-card px-2 font-mono text-[11.5px] text-ink hover:bg-track'

  return (
    <aside
      aria-label="Threads"
      className="flex w-[300px] flex-none flex-col gap-2.5 overflow-hidden border-l border-hair bg-side px-3.5 pb-4 pt-5"
    >
      <div className="flex items-center justify-between px-1">
        <h2 className="m-0 text-[18px] font-semibold tracking-[-0.03em]">Threads</h2>
        {waiting > 0 && (
          <span
            data-testid="dock-waiting"
            className="inline-flex h-[22px] items-center gap-1.5 rounded bg-need-soft px-2 text-[11.5px] font-bold text-need-ink"
          >
            <StateGlyph state="waiting" size={6} />
            {waiting} {waiting === 1 ? 'needs' : 'need'} you
          </span>
        )}
      </div>

      <div
        data-testid="dock-scope"
        className="flex min-h-[26px] flex-wrap items-center gap-1.5 px-1 text-[12px] text-quiet"
      >
        <span>Showing</span>
        {!scope.filtered ? (
          <span className="font-semibold text-ink">all threads</span>
        ) : (
          <>
            <button
              type="button"
              title="Remove this filter"
              onClick={backToBoard}
              className={chip}
              data-testid="scope-task"
            >
              <Swatch color={taskColor} />
              {scope.taskId}
              <span aria-hidden="true">×</span>
            </button>
            {scope.step !== undefined && (
              <button
                type="button"
                title="Remove this filter"
                onClick={() => selectStep(undefined)}
                className={chip}
                data-testid="scope-step"
              >
                step {scope.step}
                <span aria-hidden="true">×</span>
              </button>
            )}
          </>
        )}
      </div>

      <nav
        aria-label="Thread list"
        className="-mx-1 flex min-h-0 flex-col gap-1.5 overflow-y-auto px-1 pb-1"
      >
        {ids.map((id) => (
          <ThreadRow key={id} id={id} />
        ))}
        {ids.length === 0 && (
          <p className="m-0 rounded-lg border border-dashed border-mark px-3 py-3.5 text-[13px] text-quiet">
            {scope.filtered
              ? scope.step
                ? 'No thread on this step yet.'
                : 'No thread on this task yet.'
              : 'Threads you start appear here.'}
          </p>
        )}
        {scope.filtered && hidden > 0 && (
          <button
            type="button"
            onClick={() => setShowAll(true)}
            data-testid="show-all-threads"
            className="self-start px-1.5 text-[12px] text-quiet underline"
          >
            {hidden === 1 ? '1 other thread' : `${hidden} other threads`} · show all
          </button>
        )}
      </nav>

      <span className="flex-1" />
      <button
        type="button"
        onClick={() => openNewThread()}
        data-testid="new-thread-open"
        className="flex h-9 items-center gap-2 rounded-lg border border-hair bg-card px-3 text-[13px] font-medium hover:border-mark"
      >
        <PlusIcon />
        <span className="flex-1 text-left">
          {scope.filtered ? `New thread on ${scope.step ?? scope.taskId}` : 'New thread'}
        </span>
        <Kbd>⌘N</Kbd>
      </button>
      <button
        type="button"
        onClick={nextNeedsYou}
        disabled={waiting === 0}
        data-testid="next-needs-you"
        className="flex items-center justify-between rounded-md px-1.5 py-0.5 text-[12px] text-quiet hover:text-ink disabled:opacity-50"
      >
        <span>Next that needs you</span>
        <Kbd>⌘J</Kbd>
      </button>
      <button
        type="button"
        onClick={() => showSessions(true)}
        data-testid="show-unsorted"
        className="flex items-center justify-between rounded-md px-1.5 py-0.5 text-[12px] text-quiet hover:text-ink"
      >
        <span>Unsorted sessions</span>
        {unsorted > 0 && <span data-testid="unsorted-count">{unsorted}</span>}
      </button>
    </aside>
  )
}
