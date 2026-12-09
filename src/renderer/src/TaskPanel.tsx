import type { TaskStatus } from '../../shared/types'
import type { TaskView } from './model'
import { Prose } from './Prose'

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
    <li className="task" data-status={task.status} data-testid="task-card">
      <div className="task-head">
        <div className="task-title">{task.title}</div>
        {running && (
          <button type="button" className="task-stop" onClick={() => onStop(task.id)}>
            Stop
          </button>
        )}
      </div>
      <div className="task-meta">
        <span className="task-status" data-status={task.status}>
          {running && <span className="pulse" aria-hidden="true" />}
          {STATUS_LABEL[task.status]}
        </span>
        <span>{kindLabel(task)}</span>
      </div>
      {running && task.activity && <div className="task-activity">{task.activity}</div>}
      <div className="task-counters">{counters(task, now)}</div>

      {task.steps.length > 0 && (
        <details className="task-steps">
          <summary>
            {task.steps.length} {task.steps.length === 1 ? 'step' : 'steps'}
          </summary>
          <ol>
            {task.steps.map((step, index) => (
              <li key={index}>
                <span className="tool-name">{step.name}</span>
                {step.summary && <span className="tool-summary">{step.summary}</span>}
              </li>
            ))}
          </ol>
        </details>
      )}
      {task.summary && (
        <details className="task-report">
          <summary>Report</summary>
          <Prose text={task.summary} />
        </details>
      )}
      {children.length > 0 && (
        <ul className="task-children" aria-label={`Started by ${task.title}`}>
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
export function TaskPanel({
  tasks,
  now,
  onStop
}: {
  tasks: TaskView[]
  now: number
  onStop: (taskId: string) => void
}): React.JSX.Element {
  const running = tasks.filter((task) => task.status === 'running').length
  const ids = new Set(tasks.map((task) => task.id))
  const top = tasks.filter((task) => !task.parentId || !ids.has(task.parentId))
  return (
    <aside className="tasks" aria-label="Subagents and background commands" data-testid="tasks">
      <div className="tasks-head">
        <h2>Subagents and commands</h2>
        <span className="quiet">{running > 0 ? `${running} running` : 'None running'}</span>
      </div>
      <ul>
        {top.map((task) => (
          <TaskCard key={task.id} task={task} all={tasks} now={now} onStop={onStop} />
        ))}
      </ul>
    </aside>
  )
}
