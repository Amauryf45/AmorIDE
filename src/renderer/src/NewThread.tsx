import { useState, type ReactNode, type Ref } from 'react'
import type { SessionSummary } from '../../shared/types'
import type { TaskOption } from './tasks-model'

interface NewThreadProps {
  /** The home folder, the first folder offered. Empty until known. */
  home: string
  /** The open tasks of the workspace. When there are some, a task or "no task" must be chosen. */
  tasks: TaskOption[]
  /** The task chosen for the next thread: an id, '' for no task, undefined while not chosen. */
  task: string | undefined
  onTask: (task: string) => void
  /** Starts a thread in this folder. Throws with a reason fit to show when it cannot. */
  onStart: (cwd: string) => Promise<void>
  /** Continues a past session of this folder as a thread. Throws with a reason fit to show. */
  onResume: (session: SessionSummary, dir: string) => Promise<void>
  /** The folder box, so that the board can put the cursor in it. */
  folderRef: Ref<HTMLInputElement>
  /** What goes between the form and the past sessions: the thread list. */
  children: ReactNode
}

/** Starting a thread: its folder and its task. Below, the past sessions of that folder. */
export function NewThread({
  home,
  tasks,
  task,
  onTask,
  onStart,
  onResume,
  folderRef,
  children
}: NewThreadProps): React.JSX.Element {
  // What was typed in the folder box. Until then, the box shows the home folder.
  const [typed, setTyped] = useState<string>()
  const folder = typed ?? home
  const [startNote, setStartNote] = useState<string>()
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [sessionsNote, setSessionsNote] = useState<string>()

  const start = async (): Promise<void> => {
    const cwd = folder.trim()
    if (!cwd) return
    setStartNote(undefined)
    try {
      await onStart(cwd)
    } catch (error) {
      setStartNote(`The thread was not started: ${error instanceof Error ? error.message : error}`)
    }
  }

  const browse = async (): Promise<void> => {
    const picked = await window.api.pickFolder()
    if (picked) setTyped(picked)
  }

  const loadSessions = async (): Promise<void> => {
    setSessionsNote(undefined)
    try {
      const found = await window.api.listSessions(folder.trim())
      setSessions(found)
      if (found.length === 0) setSessionsNote('No past session in this folder.')
    } catch (error) {
      setSessions([])
      const reason = error instanceof Error ? error.message : String(error)
      setSessionsNote(`Past sessions could not be listed: ${reason}`)
    }
  }

  const resume = async (session: SessionSummary): Promise<void> => {
    setSessionsNote(undefined)
    try {
      await onResume(session, folder.trim())
    } catch (error) {
      setSessionsNote(
        `The session was not resumed: ${error instanceof Error ? error.message : error}`
      )
    }
  }

  return (
    <>
      <form
        className="new-thread"
        onSubmit={(e) => {
          e.preventDefault()
          void start()
        }}
      >
        <label htmlFor="folder">Folder</label>
        <div className="folder-row">
          <input
            id="folder"
            ref={folderRef}
            className="mono"
            value={folder}
            onChange={(e) => setTyped(e.target.value)}
            spellCheck={false}
            data-testid="folder-input"
          />
          <button type="button" onClick={() => void browse()}>
            Browse
          </button>
        </div>
        {tasks.length > 0 && (
          <>
            <label htmlFor="new-thread-task">Task</label>
            <select
              id="new-thread-task"
              value={task ?? 'not chosen'}
              onChange={(e) => onTask(e.target.value)}
              data-testid="new-thread-task"
            >
              <option value="not chosen" disabled>
                Choose a task, or no task
              </option>
              <option value="">No task</option>
              {tasks.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </>
        )}
        <button
          type="submit"
          className="primary"
          disabled={tasks.length > 0 && task === undefined}
          data-testid="new-thread"
        >
          Start a thread
        </button>
        {startNote && (
          <p className="note error" data-testid="start-note">
            {startNote}
          </p>
        )}
      </form>

      {children}

      <details className="past">
        <summary data-testid="past-sessions">Past sessions in this folder</summary>
        <button type="button" onClick={() => void loadSessions()} data-testid="show-sessions">
          Show sessions
        </button>
        {sessionsNote && <p className="quiet">{sessionsNote}</p>}
        {sessions.map((s) => (
          <button
            key={s.sessionId}
            className="session-row"
            onClick={() => void resume(s)}
            data-testid="session-row"
          >
            <span className="thread-title">{s.title}</span>
            <span className="thread-folder">{new Date(s.lastModified).toLocaleString()}</span>
          </button>
        ))}
      </details>
    </>
  )
}
