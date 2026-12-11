import { STATE_LABEL, ago, folderName, runningTasks, type ThreadView } from './model'

interface ThreadListProps {
  threads: ThreadView[]
  /** The thread in front, when a thread is what shows. */
  currentId?: string
  now: number
  /** The title of a task by its id, or the id when the task is not on the board. */
  taskTitle: (taskId: string) => string
  onSelect: (threadId: string) => void
}

/** The threads of the workspace: name, task, state, what runs alongside, folder, last activity (T1). */
export function ThreadList({
  threads,
  currentId,
  now,
  taskTitle,
  onSelect
}: ThreadListProps): React.JSX.Element {
  return (
    <nav className="threads" aria-label="Threads">
      {threads.length === 0 && <p className="quiet">Threads you start appear here.</p>}
      {threads.map((t) => {
        const side = runningTasks(t).length
        // A thread named after its task does not say it twice.
        const task = t.taskId !== null ? taskTitle(t.taskId) : undefined
        return (
          <button
            key={t.id}
            className="thread-row"
            data-testid="thread-row"
            data-state={t.state}
            aria-current={t.id === currentId ? 'true' : undefined}
            onClick={() => onSelect(t.id)}
          >
            <span className="thread-title">{t.title}</span>
            {task !== undefined && task !== t.title && (
              <span className="thread-task" data-testid="thread-row-task">
                {task}
              </span>
            )}
            <span className="thread-meta">
              <span className="state" data-state={t.state}>
                {STATE_LABEL[t.state]}
              </span>
              {side > 0 && <span className="thread-side">{side} alongside</span>}
              <span className="thread-folder">{folderName(t.cwd)}</span>
              {t.lastActivity > 0 && (
                <span className="thread-ago" data-testid="thread-row-ago">
                  {ago(t.lastActivity, now)}
                </span>
              )}
            </span>
          </button>
        )
      })}
    </nav>
  )
}
