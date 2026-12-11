import { useRef, useState } from 'react'
import type { BoardTask } from '../../shared/types'
import { STATE_LABEL, type ThreadView } from './model'
import { shortFolder } from './sessions-model'
import { taskOptions } from './tasks-model'

interface ThreadHeaderProps {
  thread: ThreadView
  home: string
  /** The tasks of the workspace, to link the thread to one. */
  tasks: BoardTask[]
  /** False when the workspace has no tasks folder and the thread no task: nothing to choose. */
  showTaskLink: boolean
  /** A task the thread is probably about, offered with one click. */
  suggestion?: BoardTask
  onRename: (title: string) => void
  onLink: (taskId: string | null) => void
  onDecline: (taskId: string) => void
  onClose: () => void
}

/** The name of a thread, its folder, its task, its state, and closing it. */
export function ThreadHeader({
  thread,
  home,
  tasks,
  showTaskLink,
  suggestion,
  onRename,
  onLink,
  onDecline,
  onClose
}: ThreadHeaderProps): React.JSX.Element {
  // The name being typed, while the thread is renamed.
  const [typed, setTyped] = useState<string>()
  // Enter and leaving the box both end the rename: only the first one counts.
  const editing = useRef(false)
  const busy =
    thread.state === 'running' || thread.state === 'waiting' || thread.state === 'background'

  const startRename = (): void => {
    editing.current = true
    setTyped(thread.title)
  }
  const endRename = (keep: boolean): void => {
    if (!editing.current) return
    editing.current = false
    const title = (typed ?? '').trim().replace(/\s+/g, ' ')
    setTyped(undefined)
    // An empty name, or the same one, changes nothing.
    if (keep && title && title !== thread.title) onRename(title)
  }

  return (
    <header className="pane-header" data-testid="header">
      <div className="pane-title">
        {typed !== undefined ? (
          <form
            className="rename"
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
              aria-label="Name of this thread"
              data-testid="rename-input"
            />
          </form>
        ) : (
          <h1>
            <button
              type="button"
              className="title-button"
              onClick={startRename}
              title="Rename this thread"
              data-testid="rename"
            >
              {thread.title}
            </button>
          </h1>
        )}
        <span className="mono path" title={thread.cwd}>
          {shortFolder(thread.cwd, home)}
        </span>
      </div>
      <div className="pane-actions">
        {suggestion && (
          <span className="suggestion">
            <button
              type="button"
              onClick={() => onLink(suggestion.id)}
              title={suggestion.title}
              data-testid="task-suggestion"
            >
              Link to {suggestion.id}
            </button>
            <button
              type="button"
              aria-label="Do not link this thread to that task"
              onClick={() => onDecline(suggestion.id)}
              data-testid="task-suggestion-decline"
            >
              No
            </button>
          </span>
        )}
        {showTaskLink && (
          <label className="mode task-link">
            <span>Task</span>
            <select
              value={thread.taskId ?? ''}
              onChange={(e) => onLink(e.target.value || null)}
              data-testid="task-link"
            >
              <option value="">No task</option>
              {taskOptions(tasks, thread.taskId).map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <span className="state" data-state={thread.state} data-testid="thread-state">
          {STATE_LABEL[thread.state]}
        </span>
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          title={
            busy
              ? 'Stop the thread first.'
              : "Removes this thread from the list. The conversation stays in Claude Code's history, under past sessions."
          }
          data-testid="close-thread"
        >
          Close thread
        </button>
      </div>
    </header>
  )
}
