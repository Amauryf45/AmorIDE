import { Command } from 'cmdk'
import { useShallow } from 'zustand/react/shallow'
import {
  nextNeedsYou,
  openNewThread,
  openTask,
  showSessions,
  showThread,
  switchWorkspace,
  togglePalette
} from './actions'
import { colorOf } from './colors'
import { STATE_LABEL } from './model'
import { boardOf, colorsOf, useApp } from './store'
import { TASK_STATUS_LABEL, groupTasks, progressText } from './tasks-model'
import { Kbd, StateGlyph, Swatch } from './ui'

const GROUP =
  'px-1 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:text-[12px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-quiet'
const ITEM =
  'flex h-10 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-[14px] data-[selected=true]:bg-track'

/** Run a palette choice, then close the palette. */
function choose(run: () => void): () => void {
  return () => {
    togglePalette(false)
    run()
  }
}

/** ⌘K: go to any task or thread, or run a command, by typing a few letters. */
export function Palette(): React.JSX.Element {
  const open = useApp((s) => s.palette)
  const threads = useApp(
    useShallow((s) =>
      s.threads
        .filter((t) => t.workspaceId === s.workspaceId)
        .map((t) => `${t.id}\u0000${t.title}\u0000${t.state}\u0000${t.taskId ?? ''}`)
    )
  )
  const board = useApp(boardOf)
  const colors = useApp(colorsOf)
  const workspaces = useApp((s) => s.workspaces)
  const workspaceId = useApp((s) => s.workspaceId)
  const tasks = groupTasks(board.tasks, false).flatMap((group) => group.tasks)

  return (
    <Command.Dialog
      open={open}
      onOpenChange={(next) => togglePalette(next)}
      label="Go to a task, thread or command"
      data-testid="palette"
      overlayClassName="anim-fade fixed inset-0 z-50 bg-scrim"
      contentClassName="anim-pop fixed left-1/2 top-[14vh] z-50 w-[min(640px,calc(100vw-32px))] -translate-x-1/2 overflow-hidden rounded-[14px] border border-hair bg-card shadow-float"
    >
      <Command.Input
        placeholder="Go to a task, thread or command"
        data-testid="palette-input"
        className="h-14 w-full border-0 border-b border-hair bg-transparent px-4 text-[16px] outline-none placeholder:text-quiet"
      />
      <Command.List className="max-h-[440px] overflow-y-auto p-1.5">
        <Command.Empty className="px-3 py-6 text-center text-quiet">Nothing matches.</Command.Empty>
        {threads.length > 0 && (
          <Command.Group heading="Threads" className={GROUP}>
            {threads.map((entry) => {
              const [id, title, state, taskId] = entry.split('\u0000')
              const threadState = state as keyof typeof STATE_LABEL
              return (
                <Command.Item
                  key={id}
                  value={`thread ${title} ${id}`}
                  onSelect={choose(() => showThread(id))}
                  className={ITEM}
                  data-testid="palette-thread"
                >
                  <Swatch color={taskId ? colorOf(taskId, colors) : undefined} />
                  <span className="flex-1 truncate">{title}</span>
                  <span
                    className={`flex items-center gap-1.5 text-[12px] ${threadState === 'waiting' ? 'font-semibold text-need-ink' : 'text-quiet'}`}
                  >
                    <StateGlyph state={threadState} size={8} />
                    {STATE_LABEL[threadState]}
                  </span>
                </Command.Item>
              )
            })}
          </Command.Group>
        )}
        {tasks.length > 0 && (
          <Command.Group heading="Tasks" className={GROUP}>
            {tasks.map((task) => (
              <Command.Item
                key={task.folder}
                value={`task ${task.id} ${task.title}`}
                onSelect={choose(() => {
                  showSessions(false)
                  openTask(task.folder)
                })}
                className={ITEM}
                data-testid="palette-task"
              >
                <Swatch color={colorOf(task.id, colors)} />
                <span className="font-mono text-[12px] text-quiet">{task.id}</span>
                <span className="flex-1 truncate">{task.title}</span>
                <span className="text-[12px] text-quiet">
                  {TASK_STATUS_LABEL[task.status]}
                  {progressText(task.progress) ? ` · ${progressText(task.progress)}` : ''}
                </span>
              </Command.Item>
            ))}
          </Command.Group>
        )}
        <Command.Group heading="Commands" className={GROUP}>
          <Command.Item
            value="new thread start"
            onSelect={choose(() => openNewThread())}
            className={ITEM}
          >
            <span className="flex-1">New thread</span>
            <Kbd>⌘N</Kbd>
          </Command.Item>
          <Command.Item
            value="next thread that needs me waiting"
            onSelect={choose(nextNeedsYou)}
            className={ITEM}
          >
            <span className="flex-1">Go to the next thread that needs me</span>
            <Kbd>⌘J</Kbd>
          </Command.Item>
          <Command.Item
            value="unsorted sessions vs code terminal"
            onSelect={choose(() => showSessions(true))}
            className={ITEM}
          >
            <span className="flex-1">Unsorted sessions</span>
          </Command.Item>
          {board.dir !== null && (
            <Command.Item
              value="change tasks folder"
              onSelect={choose(() => useApp.setState({ changingFolder: true }))}
              className={ITEM}
            >
              <span className="flex-1">Change the tasks folder</span>
            </Command.Item>
          )}
          {workspaces
            .filter((w) => w.id !== workspaceId)
            .map((w) => (
              <Command.Item
                key={w.id}
                value={`switch workspace ${w.name}`}
                onSelect={choose(() => switchWorkspace(w.id))}
                className={ITEM}
              >
                <span className="flex-1">Switch to {w.name}</span>
              </Command.Item>
            ))}
        </Command.Group>
      </Command.List>
      <div className="flex flex-wrap gap-3.5 border-t border-hair bg-side px-4 py-2.5 text-[12px] text-quiet">
        <span>
          <Kbd>↑</Kbd> <Kbd>↓</Kbd> move
        </span>
        <span>
          <Kbd>↵</Kbd> open
        </span>
        <span>
          <Kbd>esc</Kbd> close
        </span>
      </div>
    </Command.Dialog>
  )
}
