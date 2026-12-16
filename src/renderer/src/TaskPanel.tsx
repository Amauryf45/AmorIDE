import type { TaskStatus } from '../../shared/types'
import { todoText, type TaskView, type TodoItem } from './model'
import { Prose } from './Prose'
import { useApp } from './store'
import { buttonClass } from './styles'

const STATUS_LABEL: Record<TaskStatus, string> = {
  running: 'Running',
  completed: 'Done',
  failed: 'Failed',
  stopped: 'Stopped'
}

function elapsed(task: TaskView, now: number): string {
  const ms =
    task.status === 'running'
      ? now - task.startedAt
      : (task.durationMs ?? (task.endedAt ?? now) - task.startedAt)
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds} s`
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s`
}

function counters(task: TaskView, now: number): string {
  const parts = [elapsed(task, now)]
  if (task.toolUses > 0)
    parts.push(`${task.toolUses} tool ${task.toolUses === 1 ? 'call' : 'calls'}`)
  if (task.tokens) parts.push(`${(task.tokens / 1000).toFixed(1)}k tokens`)
  return parts.join(', ')
}

function kindLabel(task: TaskView): string {
  if (task.kind === 'agent') return task.agentType ?? 'Subagent'
  if (task.kind === 'shell') return 'Command'
  return 'Background task'
}

interface CardProps {
  task: TaskView
  /** Every task of the thread, to find what this one started. */
  all: TaskView[]
  now: number
  onStop: (taskId: string) => void
}

function TaskCard({ task, all, now, onStop }: CardProps): React.JSX.Element {
  const running = task.status === 'running'
  const children = all.filter((other) => other.parentId === task.id)
  return (
    <li
      className="task flex flex-col gap-1.5 rounded-lg border border-hair bg-card p-3 shadow-card"
      data-status={task.status}
      data-testid="task-card"
    >
      <div className="flex items-start gap-2">
        <div className="task-title flex-1 text-[13px] font-semibold leading-[1.3]">
          {task.title}
        </div>
        {running && (
          <button
            type="button"
            className={`task-stop ${buttonClass('secondary', 'sm')} h-6 px-2`}
            onClick={() => onStop(task.id)}
          >
            Stop
          </button>
        )}
      </div>
      <div className="flex items-center gap-2 text-[12px] text-quiet">
        <span
          className={`inline-flex items-center gap-1.5 font-semibold ${task.status === 'failed' ? 'text-err' : 'text-ink'}`}
          data-status={task.status}
        >
          {running && (
            <span className="anim-pulse size-1.5 rounded-full bg-ink" aria-hidden="true" />
          )}
          {STATUS_LABEL[task.status]}
        </span>
        <span>{kindLabel(task)}</span>
      </div>
      {running && task.activity && (
        <div className="rounded-md bg-track px-2 py-1 font-mono text-[11.5px] text-quiet">
          {task.activity}
        </div>
      )}
      <div className="text-[11.5px] text-quiet">{counters(task, now)}</div>

      {task.steps.length > 0 && (
        <details className="task-steps text-[12px] text-quiet">
          <summary>
            {task.steps.length} {task.steps.length === 1 ? 'step' : 'steps'}
          </summary>
          <ol className="m-0 mt-1 flex list-none flex-col gap-0.5 p-0">
            {task.steps.map((step, index) => (
              <li key={index} className="truncate">
                <span className="font-semibold text-ink">{step.name}</span>
                {step.summary && <span className="ml-1.5 font-mono">{step.summary}</span>}
              </li>
            ))}
          </ol>
        </details>
      )}
      {task.summary && (
        <details className="task-report text-[12px] text-quiet">
          <summary>Report</summary>
          <div className="mt-1 text-ink [&_.prose]:text-[13px]">
            <Prose text={task.summary} />
          </div>
        </details>
      )}
      {children.length > 0 && (
        <ul
          className="task-children m-0 flex list-none flex-col gap-1.5 border-l-2 border-hair p-0 pl-2"
          aria-label={`Started by ${task.title}`}
        >
          {children.map((child) => (
            <TaskCard key={child.id} task={child} all={all} now={now} onStop={onStop} />
          ))}
        </ul>
      )}
    </li>
  )
}

/**
 * Every subagent and background command of one thread, in the order they
 * started. Cards keep their place when they finish: only the rail changes.
 * What a subagent starts itself is shown inside its card.
 */
/** Claude's todo list for the work: done, being done, still to do. */
function TodoList({ todos }: { todos: TodoItem[] }): React.JSX.Element {
  const done = todos.filter((todo) => todo.status === 'completed').length
  return (
    <section className="flex flex-col gap-2" aria-label="Claude's todo list" data-testid="todos">
      <div className="flex items-baseline justify-between">
        <h2 className="m-0 text-[13px] font-semibold">Todo list</h2>
        <span className="text-[12px] text-quiet">
          {done} of {todos.length} done
        </span>
      </div>
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
        {todos.map((todo) => (
          <li
            key={todo.id}
            data-testid="todo"
            data-status={todo.status}
            className={`flex items-start gap-2 text-[13px] leading-[1.35] ${
              todo.status === 'completed'
                ? 'text-quiet line-through'
                : todo.status === 'in_progress'
                  ? 'font-semibold text-ink'
                  : 'text-ink'
            }`}
          >
            <span
              aria-hidden="true"
              className={`mt-[3px] grid size-3.5 flex-none place-items-center rounded-[4px] border ${
                todo.status === 'completed' ? 'border-ink bg-ink text-bg' : 'border-mark'
              }`}
            >
              {todo.status === 'completed' && (
                <svg
                  width="9"
                  height="9"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="m5 12 5 5 9-10" />
                </svg>
              )}
              {todo.status === 'in_progress' && (
                <span className="anim-pulse size-1.5 rounded-full bg-ink" />
              )}
            </span>
            <span className="min-w-0 flex-1">{todoText(todo)}</span>
            <span className="sr-only-text">
              {todo.status === 'completed'
                ? ', done'
                : todo.status === 'in_progress'
                  ? ', in progress'
                  : ', to do'}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * Beside the conversation: Claude's todo list, and the subagents and
 * background commands of the thread. Shown when there is either.
 */
export function TaskPanel({
  tasks,
  todos,
  onStop
}: {
  tasks: TaskView[]
  todos: TodoItem[]
  onStop: (taskId: string) => void
}): React.JSX.Element {
  const now = useApp((s) => s.now)
  const running = tasks.filter((task) => task.status === 'running').length
  const ids = new Set(tasks.map((task) => task.id))
  const top = tasks.filter((task) => !task.parentId || !ids.has(task.parentId))
  return (
    <aside
      className="tasks flex w-[290px] flex-none flex-col gap-4 overflow-y-auto border-l border-hair bg-side p-4"
      aria-label="Todo list, subagents and background commands"
      data-testid="alongside"
    >
      {todos.length > 0 && <TodoList todos={todos} />}
      {tasks.length > 0 && (
        <section className="flex flex-col gap-2.5" data-testid="tasks">
          <div className="flex items-baseline justify-between">
            <h2 className="m-0 text-[13px] font-semibold">Alongside</h2>
            <span className="text-[12px] text-quiet">
              {running > 0 ? `${running} running` : 'None running'}
            </span>
          </div>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {top.map((task) => (
              <TaskCard key={task.id} task={task} all={tasks} now={now} onStop={onStop} />
            ))}
          </ul>
        </section>
      )}
    </aside>
  )
}
