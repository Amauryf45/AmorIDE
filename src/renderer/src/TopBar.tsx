import { DropdownMenu } from 'radix-ui'
import { useShallow } from 'zustand/react/shallow'
import { switchWorkspace, togglePalette } from './actions'
import { waitingIn } from './model'
import { boardOf, frontOf, useApp } from './store'
import { showBoard, showFiles } from './files-actions'
import { toggleTerminals } from './terminal-actions'
import { DotsIcon, Kbd, PlusIcon, SearchIcon } from './ui'
import { openWorkspaceDialog } from './workspace-actions'
import { menuContentClass, menuItemClass } from './styles'

/** The brand, the workspaces, the palette and the app's settings. */
export function TopBar(): React.JSX.Element {
  const workspaces = useApp((s) => s.workspaces)
  const workspaceId = useApp((s) => s.workspaceId)
  // How many threads need me in each workspace: changes rarely, compared as plain numbers.
  const waiting = useApp(useShallow((s) => s.workspaces.map((w) => waitingIn(s.threads, w.id))))
  // Workspaces with an answer I have not read.
  const replied = useApp(
    useShallow((s) =>
      s.workspaces.map((w) => s.threads.some((t) => t.workspaceId === w.id && t.unread))
    )
  )
  const view = useApp((s) => frontOf(s).view)
  const terminalOpen = useApp((s) => s.terminalOpen)
  const hasFolder = useApp((s) => boardOf(s).dir !== null)

  return (
    <header className="flex min-h-14 flex-wrap items-center gap-3.5 border-b border-hair px-6 py-2.5">
      <span className="text-[15px] font-bold tracking-[-0.02em]">AmorIDE</span>
      <div
        role="tablist"
        aria-label="Workspaces"
        className="flex rounded-lg border border-hair bg-side p-0.5"
      >
        {workspaces.map((workspace, index) => {
          const selected = workspace.id === workspaceId
          const count = selected ? 0 : waiting[index]
          return (
            <button
              key={workspace.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => switchWorkspace(workspace.id)}
              title={index < 9 ? `${workspace.name} (⌘${index + 1})` : workspace.name}
              data-testid="workspace"
              data-workspace={workspace.id}
              className={`flex h-7 items-center gap-1.5 rounded-md px-3.5 text-[12.5px] ${
                selected ? 'bg-ink font-semibold text-bg' : 'text-quiet hover:text-ink'
              }`}
            >
              {workspace.name}
              {!selected && count === 0 && replied[index] && (
                <span
                  title="A thread has a new reply there"
                  data-testid="workspace-replied"
                  className="size-1.5 rounded-full bg-ink"
                />
              )}
              {count > 0 && (
                <span
                  title={`${count} ${count === 1 ? 'thread needs' : 'threads need'} you there`}
                  data-testid="workspace-waiting"
                  className="inline-flex items-center gap-1 rounded bg-need-soft px-1.5 text-[11px] font-bold text-need-ink"
                >
                  <span aria-hidden="true" className="inline-block size-1.5 rotate-45 bg-need" />
                  {count}
                </span>
              )}
            </button>
          )
        })}
        <button
          type="button"
          onClick={() => openWorkspaceDialog({ kind: 'new' })}
          aria-label="New workspace"
          title="New workspace: a folder, and how its tasks are read"
          data-testid="workspace-new"
          className="grid h-7 w-7 place-items-center rounded-md text-quiet hover:bg-track hover:text-ink"
        >
          <PlusIcon />
        </button>
      </div>
      <div
        role="tablist"
        aria-label="What the centre shows"
        className="flex rounded-lg border border-hair bg-side p-0.5"
      >
        {(
          [
            ['board', 'Tasks', showBoard],
            ['files', 'Files', () => void showFiles()]
          ] as const
        ).map(([key, label, show]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={view === key}
            onClick={show}
            data-testid={`view-${key}`}
            className={`flex h-7 items-center rounded-md px-3.5 text-[12.5px] ${
              view === key
                ? 'bg-card font-semibold text-ink shadow-card'
                : 'text-quiet hover:text-ink'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <span className="flex-1" />
      <button
        type="button"
        onClick={() => void toggleTerminals()}
        aria-pressed={terminalOpen}
        title="Terminals (⌃`)"
        data-testid="terminal-toggle"
        className={`flex h-8 items-center gap-2 rounded-lg border px-3 text-[12.5px] ${
          terminalOpen
            ? 'border-ink bg-track font-semibold text-ink'
            : 'border-hair bg-card text-quiet hover:border-mark hover:text-ink'
        }`}
      >
        Terminal
        <Kbd>⌃`</Kbd>
      </button>
      <button
        type="button"
        onClick={() => togglePalette(true)}
        data-testid="palette-open"
        className="flex h-8 min-w-[300px] items-center gap-2.5 rounded-lg border border-hair bg-side px-2.5 text-[12.5px] text-quiet hover:border-mark"
      >
        <SearchIcon />
        <span className="flex-1 text-left">Go to a task, thread or command</span>
        <Kbd>⌘K</Kbd>
      </button>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger
          aria-label="App settings"
          data-testid="app-menu"
          className="grid size-8 place-items-center rounded-lg border border-hair bg-card text-ink hover:border-mark"
        >
          <DotsIcon />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={6} className={menuContentClass}>
            <DropdownMenu.Item
              className={menuItemClass}
              disabled={!hasFolder}
              onSelect={() => useApp.setState({ changingFolder: true })}
              data-testid="change-folder"
            >
              Change the tasks folder
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={menuItemClass}
              onSelect={() => useApp.setState({ editingTicketUrl: true })}
              data-testid="ticket-url-open"
            >
              Ticket link…
            </DropdownMenu.Item>
            <DropdownMenu.Separator className="my-1 h-px bg-hair" />
            <DropdownMenu.Item
              className={menuItemClass}
              onSelect={() => openWorkspaceDialog({ kind: 'reading' })}
              data-testid="workspace-reading-open"
            >
              How this workspace reads its tasks…
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={menuItemClass}
              onSelect={() => openWorkspaceDialog({ kind: 'rename' })}
              data-testid="workspace-rename-open"
            >
              Rename this workspace…
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={menuItemClass}
              disabled={workspaces.length <= 1}
              onSelect={() => openWorkspaceDialog({ kind: 'hide' })}
              data-testid="workspace-hide-open"
            >
              Put this workspace away…
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </header>
  )
}
