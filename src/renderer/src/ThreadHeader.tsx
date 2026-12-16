import { toggleThreadTerminal } from './terminal-actions'
import { Dialog, DropdownMenu } from 'radix-ui'
import { useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { declineLink, linkStep, linkTask, openTaskOf, removeThread, renameThread } from './actions'
import { shortFolder } from './sessions-model'
import { boardOf, useApp } from './store'
import { suggestTask, taskOptions } from './tasks-model'
import { DotsIcon, Kbd, StateTag } from './ui'
import { buttonClass, menuContentClass, menuItemClass } from './styles'

const select =
  'h-7 max-w-[240px] rounded-md border border-hair bg-card px-1.5 text-[12.5px] text-ink'

/** The name of a thread, its task and step, its state, and closing it. */
export function ThreadHeader({ id }: { id: string }): React.JSX.Element {
  const t = useApp(
    useShallow((s) => {
      const thread = s.threads.find((x) => x.id === id)!
      return {
        title: thread.title,
        cwd: thread.cwd,
        state: thread.state,
        taskId: thread.taskId,
        stepId: thread.stepId,
        declined: s.declined
      }
    })
  )
  const board = useApp(boardOf)
  const home = useApp((s) => s.home)
  const terminalOpen = useApp((s) => s.threadTerminalOpen[id] ?? false)
  // The name being typed, while the thread is renamed.
  const [typed, setTyped] = useState<string>()
  // Enter and leaving the box both end the rename: only the first one counts.
  const editing = useRef(false)
  const busy = t.state === 'running' || t.state === 'waiting' || t.state === 'background'
  const task = board.tasks.find((x) => x.id === t.taskId)
  const offered = suggestTask({ title: t.title, taskId: t.taskId }, board.tasks)
  const suggestion = offered && !t.declined.includes(`${id}:${offered.id}`) ? offered : undefined

  const startRename = (): void => {
    editing.current = true
    setTyped(t.title)
  }
  const endRename = (keep: boolean): void => {
    if (!editing.current) return
    editing.current = false
    const title = (typed ?? '').trim().replace(/\s+/g, ' ')
    setTyped(undefined)
    // An empty name, or the same one, changes nothing.
    if (keep && title && title !== t.title) void renameThread(id, title)
  }

  return (
    <header data-testid="header" className="flex flex-col gap-2.5 border-b border-hair px-5 py-3.5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-0 flex-[1_1_260px] flex-col gap-0.5">
          {typed !== undefined ? (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                endRename(true)
              }}
            >
              <input
                autoFocus
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                onBlur={() => endRename(true)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') endRename(false)
                }}
                data-keeps-escape="true"
                aria-label="Name of this thread"
                data-testid="rename-input"
                className="h-8 w-full rounded-md border border-mark bg-card px-2 text-[18px] font-semibold tracking-[-0.03em]"
              />
            </form>
          ) : (
            <Dialog.Title className="m-0 text-[20px] font-semibold leading-[1.2] tracking-[-0.03em]">
              <button
                type="button"
                onClick={startRename}
                title="Rename this thread"
                data-testid="rename"
                className="max-w-full truncate text-left hover:underline hover:decoration-mark hover:underline-offset-4"
              >
                {t.title}
              </button>
            </Dialog.Title>
          )}
          <span className="truncate font-mono text-[12px] text-quiet" title={t.cwd}>
            {t.taskId &&
              (task ? (
                <button
                  type="button"
                  onClick={() => openTaskOf(task.folder, t.stepId)}
                  title={`Open ${task.title}`}
                  data-testid="open-thread-task"
                  className="underline decoration-hair underline-offset-2 hover:text-ink hover:decoration-mark"
                >
                  {t.taskId}
                  {t.stepId ? ` › ${t.stepId}` : ''}
                </button>
              ) : (
                <>
                  {t.taskId}
                  {t.stepId ? ` › ${t.stepId}` : ''}
                </>
              ))}
            {t.taskId ? ' · ' : ''}
            {shortFolder(t.cwd, home)}
          </span>
        </div>
        {suggestion && (
          <span className="inline-flex overflow-hidden rounded-md border border-mark">
            <button
              type="button"
              onClick={() => void linkTask(id, suggestion.id)}
              title={suggestion.title}
              data-testid="task-suggestion"
              className="h-7 px-2.5 text-[12.5px] font-medium hover:bg-track"
            >
              Link to {suggestion.id}
            </button>
            <button
              type="button"
              aria-label="Do not link this thread to that task"
              onClick={() => declineLink(id, suggestion.id)}
              data-testid="task-suggestion-decline"
              className="h-7 border-l border-mark px-2.5 text-[12.5px] text-quiet hover:bg-track"
            >
              No
            </button>
          </span>
        )}
        <StateTag state={t.state} />
        <button
          type="button"
          onClick={() => void toggleThreadTerminal(id)}
          aria-pressed={terminalOpen}
          title="This thread's own terminal: the commands it sends go there"
          data-testid="thread-terminal-toggle"
          className={buttonClass(terminalOpen ? 'primary' : 'secondary', 'sm')}
        >
          Terminal <Kbd>⌃`</Kbd>
        </button>
        <Dialog.Close data-testid="close-window" className={buttonClass('secondary', 'sm')}>
          Close <Kbd>esc</Kbd>
        </Dialog.Close>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger
            aria-label="Thread settings"
            data-testid="thread-menu"
            className="grid size-7 place-items-center rounded-md border border-hair bg-card hover:border-mark"
          >
            <DotsIcon />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" sideOffset={6} className={menuContentClass}>
              <DropdownMenu.Item
                className={menuItemClass}
                disabled={busy}
                onSelect={() => void removeThread(id)}
                data-testid="close-thread"
                title={busy ? 'Stop the thread first.' : undefined}
              >
                Remove from the list
              </DropdownMenu.Item>
              <p className="m-0 px-2 pb-1 text-[11.5px] text-quiet">
                The conversation stays in Claude Code&apos;s history.
              </p>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>

      {(board.dir !== null || t.taskId !== null) && (
        <div className="flex flex-wrap items-center gap-3 text-[12px] text-quiet">
          <label className="inline-flex items-center gap-1.5">
            Task
            <select
              value={t.taskId ?? ''}
              onChange={(e) => void linkTask(id, e.target.value || null)}
              data-testid="task-link"
              className={select}
            >
              <option value="">No task</option>
              {taskOptions(board.tasks, t.taskId).map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          {task && task.subtasks.length > 0 && (
            <label className="inline-flex items-center gap-1.5">
              Step
              <select
                value={t.stepId ?? ''}
                onChange={(e) => void linkStep(id, e.target.value || null)}
                data-testid="step-link"
                className={select}
              >
                <option value="">The whole task</option>
                {task.subtasks.map((step) => (
                  <option key={step.file} value={step.id}>
                    {step.id} · {step.title}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
    </header>
  )
}
