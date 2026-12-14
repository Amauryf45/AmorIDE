import { Dialog } from 'radix-ui'
import { useState } from 'react'
import type { SessionSummary } from '../../shared/types'
import { closeNewThread, reasonOf, resumeSession, setNewThread, startThread } from './actions'
import { colorOf } from './colors'
import { useApp, useBoard, useColors } from './store'
import { taskOptions } from './tasks-model'
import { Kbd, Swatch } from './ui'
import { buttonClass } from './styles'

const field = 'h-9 w-full rounded-lg border border-mark bg-card px-3 text-[13px]'

/** The form inside the dialog. Mounted only while it is open, so it starts fresh each time. */
function NewThreadForm(): React.JSX.Element {
  const form = useApp((s) => s.newThread)!
  const home = useApp((s) => s.home)
  const lastFolder = useApp((s) => s.folder)
  const board = useBoard()
  const colors = useColors()
  const [typed, setTyped] = useState<string>()
  const folder = typed ?? (lastFolder || home)
  const [note, setNote] = useState<string>()
  const [sessions, setSessions] = useState<SessionSummary[]>()
  const [sessionsNote, setSessionsNote] = useState<string>()
  const options = taskOptions(board.tasks, form.task || null)
  const task = board.tasks.find((t) => t.id === form.task)
  const mustChoose = options.length > 0 && form.task === undefined

  const start = async (): Promise<void> => {
    const cwd = folder.trim()
    if (!cwd || mustChoose) return
    setNote(undefined)
    try {
      await startThread(cwd)
    } catch (error) {
      setNote(`The thread was not started: ${reasonOf(error)}`)
    }
  }

  const listSessions = async (): Promise<void> => {
    setSessionsNote(undefined)
    try {
      const found = await window.api.listSessions(folder.trim())
      setSessions(found)
      if (found.length === 0) setSessionsNote('No past session in this folder.')
    } catch (error) {
      setSessions([])
      setSessionsNote(`Past sessions could not be listed: ${reasonOf(error)}`)
    }
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        void start()
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor="folder" className="text-[12px] font-semibold text-quiet">
          Folder Claude works in
        </label>
        <div className="flex gap-2">
          <input
            id="folder"
            value={folder}
            onChange={(event) => setTyped(event.target.value)}
            spellCheck={false}
            data-testid="folder-input"
            className={`${field} font-mono text-[12.5px]`}
          />
          <button
            type="button"
            className={buttonClass()}
            onClick={() =>
              void window.api.pickFolder().then((picked) => picked && setTyped(picked))
            }
          >
            Browse
          </button>
        </div>
      </div>

      {options.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="new-thread-task"
            className="flex items-center gap-2 text-[12px] font-semibold text-quiet"
          >
            Task
            {task && <Swatch color={colorOf(task.id, colors)} />}
          </label>
          <select
            id="new-thread-task"
            value={form.task ?? 'not chosen'}
            onChange={(event) => setNewThread({ task: event.target.value, step: null })}
            data-testid="new-thread-task"
            className={field}
          >
            <option value="not chosen" disabled>
              Choose a task, or no task
            </option>
            <option value="">No task</option>
            {options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      )}

      {task && task.subtasks.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="new-thread-step" className="text-[12px] font-semibold text-quiet">
            Step
          </label>
          <select
            id="new-thread-step"
            value={form.step ?? ''}
            onChange={(event) => setNewThread({ step: event.target.value || null })}
            data-testid="new-thread-step"
            className={field}
          >
            <option value="">The whole task</option>
            {task.subtasks.map((step) => (
              <option key={step.file} value={step.id}>
                {step.id} · {step.title}
              </option>
            ))}
          </select>
        </div>
      )}

      {note && (
        <p className="m-0 text-[13px] text-err" data-testid="start-note">
          {note}
        </p>
      )}

      <div className="flex items-center gap-2">
        <button
          type="submit"
          className={buttonClass('primary')}
          disabled={mustChoose || !folder.trim()}
          data-testid="new-thread"
        >
          Start the thread
        </button>
        <Dialog.Close className={buttonClass('ghost')}>Cancel</Dialog.Close>
      </div>

      <details className="border-t border-hair pt-3 text-[13px] text-quiet">
        <summary data-testid="past-sessions">Or continue a past session of this folder</summary>
        <div className="mt-2 flex flex-col gap-1.5">
          <button
            type="button"
            className={`${buttonClass('secondary', 'sm')} self-start`}
            onClick={() => void listSessions()}
            data-testid="show-sessions"
          >
            Show sessions
          </button>
          {sessionsNote && <p className="m-0">{sessionsNote}</p>}
          {sessions?.map((session) => (
            <button
              key={session.sessionId}
              type="button"
              onClick={() =>
                resumeSession(session, folder.trim()).catch((error: unknown) =>
                  setSessionsNote(`The session was not resumed: ${reasonOf(error)}`)
                )
              }
              data-testid="session-row"
              className="flex items-center justify-between gap-3 rounded-lg border border-hair bg-card px-3 py-2 text-left text-ink hover:border-mark"
            >
              <span className="thread-title truncate font-medium">{session.title}</span>
              <span className="flex-none text-[12px] text-quiet">
                {new Date(session.lastModified).toLocaleString()}
              </span>
            </button>
          ))}
        </div>
      </details>
    </form>
  )
}

/** Starting a thread: its folder, its task and its step. */
export function NewThreadDialog(): React.JSX.Element {
  const open = useApp((s) => s.newThread !== null)
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && closeNewThread()}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-fade fixed inset-0 z-40 bg-scrim" />
        <Dialog.Content
          data-testid="new-thread-dialog"
          className="anim-pop fixed left-1/2 top-[12vh] z-50 flex max-h-[76vh] w-[min(560px,calc(100vw-32px))] -translate-x-1/2 flex-col gap-4 overflow-auto rounded-xl border border-hair bg-card p-6 shadow-float"
        >
          <div className="flex items-center justify-between">
            <Dialog.Title className="m-0 text-[20px] font-semibold tracking-[-0.03em]">
              New thread
            </Dialog.Title>
            <Kbd>esc</Kbd>
          </div>
          <Dialog.Description className="sr-only-text">
            Choose the folder, the task and the step of the thread.
          </Dialog.Description>
          {open && <NewThreadForm />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
