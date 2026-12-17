// A thread's own terminals, at the bottom of its window, as tabs: the commands
// the thread sends land in the one in front, apart from the workspace's
// terminals, and the conversation stays in view while I use them. Esc in them
// stays with the shell.

import { useEffect, useMemo } from 'react'
import type { TerminalInfo } from '../../shared/types'
import {
  closeTerminal,
  newThreadTerminal,
  refreshTerminals,
  showThreadTerminal,
  toggleThreadTerminal
} from './terminal-actions'
import { Screen } from './TerminalPanel'
import { useApp } from './store'
import { PlusIcon, RetryButton } from './ui'

const NO_TERMINALS: TerminalInfo[] = []

function folderName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1) || path
}

export function ThreadTerminal({ id }: { id: string }): React.JSX.Element | null {
  const open = useApp((s) => s.threadTerminalOpen[id] ?? false)
  const all = useApp((s) => s.terminals[s.workspaceId] ?? NO_TERMINALS)
  const terminals = useMemo(() => all.filter((t) => t.threadId === id), [all, id])
  const active = useApp((s) => s.activeThreadTerminal[id])
  const height = useApp((s) => s.threadTerminalHeight)
  const error = useApp((s) => s.terminalError[id])

  // Where each shell is, for its tab, every few seconds while they show.
  useEffect(() => {
    if (!open) return
    const timer = setInterval(() => void refreshTerminals(), 3000)
    return () => clearInterval(timer)
  }, [open])

  if (!open) return null
  const front = terminals.some((t) => t.id === active) ? active : terminals[0]?.id
  const startDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    const startY = event.clientY
    const startHeight = height
    const move = (e: PointerEvent): void =>
      useApp.setState({
        threadTerminalHeight: Math.min(
          Math.max(startHeight + startY - e.clientY, 100),
          window.innerHeight * 0.6
        )
      })
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <section
      aria-label="This thread's terminals"
      data-testid="thread-terminal"
      data-keeps-escape="true"
      className="relative flex flex-none flex-col border-t border-hair bg-card"
      style={{ height }}
    >
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize the terminals"
        onPointerDown={startDrag}
        className="absolute -top-1 left-0 right-0 z-10 h-2 cursor-row-resize"
      />
      <div className="flex h-9 flex-none items-center gap-1 border-b border-hair bg-side px-2">
        <div
          role="tablist"
          aria-label="This thread's terminals"
          className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
        >
          {terminals.map((terminal) => {
            const selected = terminal.id === front
            return (
              <div
                key={terminal.id}
                role="tab"
                aria-selected={selected}
                data-testid="thread-terminal-tab"
                className={`flex h-7 flex-none items-center gap-1 rounded-md pl-2.5 pr-1 text-[12px] ${
                  selected
                    ? 'bg-card font-semibold text-ink shadow-card'
                    : 'text-quiet hover:text-ink'
                }`}
              >
                <button
                  type="button"
                  onClick={() => showThreadTerminal(id, terminal.id)}
                  title={terminal.cwd}
                >
                  {terminal.title}
                  <span className="ml-1.5 font-mono font-normal text-quiet">
                    {folderName(terminal.cwd)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => closeTerminal(terminal.id)}
                  aria-label={`Close ${terminal.title}`}
                  title="Ends its shell"
                  data-testid="thread-terminal-close"
                  className="grid size-5 place-items-center rounded text-quiet hover:bg-track hover:text-ink"
                >
                  ×
                </button>
              </div>
            )
          })}
          <button
            type="button"
            onClick={() => void newThreadTerminal(id).catch(() => undefined)}
            aria-label="New terminal for this thread"
            title="New terminal for this thread"
            data-testid="thread-terminal-new"
            className="grid size-7 flex-none place-items-center rounded-md text-quiet hover:bg-track hover:text-ink"
          >
            <PlusIcon />
          </button>
        </div>
        <button
          type="button"
          onClick={() => void toggleThreadTerminal(id, false)}
          title="Hides them; the shells keep running"
          data-testid="thread-terminal-hide"
          className="h-7 rounded-md px-2 text-[12px] text-quiet hover:bg-track hover:text-ink"
        >
          Hide
        </button>
      </div>
      <div className="relative min-h-0 flex-1">
        {terminals.map((terminal) => (
          <Screen key={terminal.id} terminal={terminal} shown={terminal.id === front} />
        ))}
        {terminals.length === 0 &&
          (error ? (
            <p className="m-0 p-3 text-[13px] text-err" data-testid="terminal-error">
              The terminal could not start: {error}
              <RetryButton onRetry={() => void newThreadTerminal(id).catch(() => undefined)} />
            </p>
          ) : (
            <p className="m-0 p-3 text-[13px] text-quiet">Starting…</p>
          ))}
      </div>
    </section>
  )
}
