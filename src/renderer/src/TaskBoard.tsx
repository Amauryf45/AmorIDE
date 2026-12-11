import { useEffect, useState } from 'react'
import type { BoardTask, TaskBoard as Board } from '../../shared/types'
import { STATE_LABEL } from './model'
import { Prose } from './Prose'
import {
  TASK_STATUS_LABEL,
  closedCount,
  groupTasks,
  mostUrgent,
  progressText,
  threadsOf,
  type LinkedThread
} from './tasks-model'

interface BoardProps {
  board: Board
  threads: LinkedThread[]
  home: string
  /** Chooses the folder the tasks are read from. Rejects with the reason when it cannot. */
  onSetDir: (dir: string) => Promise<void>
  onPickFolder: () => Promise<string | null>
  onOpenThread: (threadId: string) => void
  /** Prepares a new thread about this task. */
  onStartThread: (taskId: string) => void
  readFile: (folder: string, file: string) => Promise<string>
}

function shortPath(path: string, home: string): string {
  return home && path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path
}

/** The form to say where the tasks are. */
function FolderForm({
  initial,
  onSetDir,
  onPickFolder,
  onCancel
}: {
  initial: string
  onSetDir: BoardProps['onSetDir']
  onPickFolder: BoardProps['onPickFolder']
  onCancel?: () => void
}): React.JSX.Element {
  const [draft, setDraft] = useState(initial)
  const [note, setNote] = useState<string>()
  return (
    <form
      className="tasks-folder-form"
      onSubmit={(event) => {
        event.preventDefault()
        setNote(undefined)
        onSetDir(draft.trim()).catch((error: unknown) =>
          setNote(error instanceof Error ? error.message : String(error))
        )
      }}
    >
      <label htmlFor="tasks-folder">Tasks folder</label>
      <div className="folder-row">
        <input
          id="tasks-folder"
          className="mono"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          spellCheck={false}
          data-testid="tasks-folder-input"
        />
        <button
          type="button"
          onClick={() => void onPickFolder().then((picked) => picked && setDraft(picked))}
        >
          Browse
        </button>
        <button
          type="submit"
          className="primary"
          disabled={!draft.trim()}
          data-testid="tasks-folder-use"
        >
          Use this folder
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
      {note && <p className="note error">{note}</p>}
    </form>
  )
}

function Progress({ task }: { task: BoardTask }): React.JSX.Element | null {
  const text = progressText(task.progress)
  if (!text) return null
  return (
    <span className="task-progress" data-testid="task-progress">
      <progress
        value={task.progress.done}
        max={task.progress.total}
        aria-label={`${text} subtasks done`}
      />
      {text}
    </span>
  )
}

function TaskDetail({
  task,
  threads,
  plan,
  onOpenThread,
  onStartThread
}: {
  task: BoardTask
  threads: LinkedThread[]
  plan: { text?: string; error?: string } | undefined
  onOpenThread: (threadId: string) => void
  onStartThread: (taskId: string) => void
}): React.JSX.Element {
  return (
    <article className="task-detail" data-testid="task-detail">
      <header>
        <h2>{task.title}</h2>
        <dl className="task-facts">
          <dt>Id</dt>
          <dd className="mono">{task.id}</dd>
          <dt>Status</dt>
          <dd className="task-status" data-status={task.status}>
            {TASK_STATUS_LABEL[task.status]}
            {task.format === 'legacy' && task.status !== 'unknown' && (
              <span className="quiet"> (from its subtasks)</span>
            )}
          </dd>
          {task.updated && (
            <>
              <dt>Updated</dt>
              <dd>{task.updated}</dd>
            </>
          )}
          {task.jira && (
            <>
              <dt>Ticket</dt>
              <dd className="mono">{task.jira}</dd>
            </>
          )}
          {task.prs.length > 0 && (
            <>
              <dt>Pull requests</dt>
              <dd>
                {task.prs.map((url) => (
                  <a key={url} href={url} target="_blank" rel="noreferrer">
                    {url}
                  </a>
                ))}
              </dd>
            </>
          )}
        </dl>
      </header>

      {task.problems.length > 0 && (
        <section className="task-problems" data-testid="task-problems">
          <h3>This task could not be read fully</h3>
          <ul>
            {task.problems.map((problem, index) => (
              <li key={index}>{problem}</li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h3>Threads</h3>
        {threads.length === 0 ? (
          <p className="quiet">No thread is linked to this task.</p>
        ) : (
          <ul className="task-threads">
            {threads.map((thread) => (
              <li key={thread.id}>
                <button
                  type="button"
                  className="task-thread"
                  data-state={thread.state}
                  onClick={() => onOpenThread(thread.id)}
                  data-testid="task-thread"
                >
                  <span className="thread-title">{thread.title}</span>
                  <span className="state" data-state={thread.state}>
                    {STATE_LABEL[thread.state]}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <button
          type="button"
          className="task-start"
          onClick={() => onStartThread(task.id)}
          data-testid="start-on-task"
        >
          Start a thread on this task
        </button>
      </section>

      {task.subtasks.length > 0 && (
        <section>
          <h3>
            Subtasks <Progress task={task} />
          </h3>
          <ol className="subtasks">
            {task.subtasks.map((subtask) => (
              <li key={subtask.file} data-status={subtask.status} data-testid="subtask">
                <span className="subtask-status">{TASK_STATUS_LABEL[subtask.status]}</span>
                <span className="mono subtask-id">{subtask.id}</span>
                <span className="subtask-title">
                  {subtask.title}
                  {subtask.problems.map((problem, index) => (
                    <span key={index} className="subtask-problem">
                      {problem}
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {task.entryFile && (
        <section>
          <h3>
            Plan <span className="quiet mono task-file">{task.entryFile}</span>
          </h3>
          <div className="task-plan" data-testid="task-plan">
            {plan?.error ? (
              <p className="note error">The plan could not be read: {plan.error}</p>
            ) : plan?.text === undefined ? (
              <p className="quiet">Reading the plan.</p>
            ) : plan.text.trim() ? (
              <Prose text={plan.text} />
            ) : (
              <p className="quiet">The file has no text.</p>
            )}
          </div>
        </section>
      )}
    </article>
  )
}

/**
 * The tasks of the workspace, by status, with their progress and their
 * threads. Selecting one shows its subtasks and its plan.
 */
export function TaskBoard({
  board,
  threads,
  home,
  onSetDir,
  onPickFolder,
  onOpenThread,
  onStartThread,
  readFile
}: BoardProps): React.JSX.Element {
  const [showClosed, setShowClosed] = useState(false)
  const [changingFolder, setChangingFolder] = useState(false)
  const [selected, setSelected] = useState<string>()
  const [plan, setPlan] = useState<{ folder: string; text?: string; error?: string }>()

  const task = board.tasks.find((candidate) => candidate.folder === selected)
  const entryFile = task?.entryFile
  const folder = task?.folder

  // The plan is read when a task is selected, and again each time the board
  // changes: the plan file may be what changed.
  useEffect(() => {
    if (!folder || !entryFile) return
    let current = true
    readFile(folder, entryFile).then(
      (text) => current && setPlan({ folder, text }),
      (error: unknown) =>
        current &&
        setPlan({ folder, error: error instanceof Error ? error.message : String(error) })
    )
    return () => {
      current = false
    }
  }, [folder, entryFile, board, readFile])

  if (board.dir === null) {
    return (
      <section className="board board-empty" data-testid="board">
        <div className="board-intro">
          <h1>Tasks</h1>
          <p>
            Choose the folder your tasks are in. Each task is a folder with a <code>plan.md</code>,
            and its subtasks are the files under <code>subtasks/</code>. The files are only read,
            never changed.
          </p>
          <FolderForm initial="" onSetDir={onSetDir} onPickFolder={onPickFolder} />
        </div>
      </section>
    )
  }

  const groups = groupTasks(board.tasks, showClosed)
  const closed = closedCount(board.tasks)

  return (
    <section className="board" data-testid="board">
      <header className="board-header">
        <div className="pane-title">
          <h1>Tasks</h1>
          <span className="mono path" title={board.dir}>
            {shortPath(board.dir, home)}
          </span>
        </div>
        <div className="pane-actions">
          {closed > 0 && (
            <label className="board-toggle">
              <input
                type="checkbox"
                checked={showClosed}
                onChange={(event) => setShowClosed(event.target.checked)}
                data-testid="show-closed"
              />
              Show {closed} done or dropped
            </label>
          )}
          <button type="button" onClick={() => setChangingFolder(true)} data-testid="change-folder">
            Change folder
          </button>
        </div>
      </header>

      {changingFolder && (
        <div className="board-folder">
          <FolderForm
            initial={board.dir}
            onSetDir={(dir) => onSetDir(dir).then(() => setChangingFolder(false))}
            onPickFolder={onPickFolder}
            onCancel={() => setChangingFolder(false)}
          />
        </div>
      )}

      <div className="board-body">
        <nav className="task-list" aria-label="Tasks">
          {board.error && (
            <p className="note error" data-testid="board-error">
              {board.error}
            </p>
          )}
          {!board.error && board.tasks.length === 0 && (
            <p className="quiet">This folder has no task folder in it.</p>
          )}
          {!board.error && board.tasks.length > 0 && groups.length === 0 && (
            <p className="quiet">No open task. All {closed} are done or dropped.</p>
          )}
          {groups.map((group) => (
            <section key={group.status} data-testid="task-group" data-status={group.status}>
              <h2>
                {group.label} <span className="quiet">{group.tasks.length}</span>
              </h2>
              {group.tasks.map((entry) => {
                const linked = threadsOf(entry, threads)
                const urgent = mostUrgent(linked)
                return (
                  <button
                    key={entry.folder}
                    type="button"
                    className="task-row"
                    data-status={entry.status}
                    data-testid="task-row"
                    aria-current={entry.folder === selected ? 'true' : undefined}
                    onClick={() => setSelected(entry.folder)}
                  >
                    <span className="thread-title">{entry.title}</span>
                    <span className="task-row-meta">
                      <span className="mono task-row-id">{entry.id}</span>
                      <Progress task={entry} />
                      {entry.problems.length > 0 && (
                        <span className="task-row-problem">Not fully read</span>
                      )}
                      {urgent && (
                        <span className="state" data-state={urgent} data-testid="task-row-thread">
                          {linked.length === 1
                            ? STATE_LABEL[urgent]
                            : `${linked.length} threads, ${STATE_LABEL[urgent].toLowerCase()}`}
                        </span>
                      )}
                    </span>
                  </button>
                )
              })}
            </section>
          ))}
        </nav>

        <div className="task-pane">
          {task ? (
            <TaskDetail
              task={task}
              threads={threadsOf(task, threads)}
              plan={plan?.folder === task.folder ? plan : undefined}
              onOpenThread={onOpenThread}
              onStartThread={onStartThread}
            />
          ) : (
            <p className="quiet task-pane-empty">
              Select a task to see its subtasks, its plan and its threads.
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
