// The terminals of the workspace in front, in a panel under the centre: tabs,
// and the screen of the one in front. Each screen stays alive while its tab is
// hidden, so nothing it showed is lost when I switch.

import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { useEffect, useMemo, useRef } from 'react'
import type { TerminalInfo } from '../../shared/types'
import {
  attachScreen,
  closeTerminal,
  detachScreen,
  newTerminal,
  refreshTerminals,
  setFocusTerminal,
  showTerminal,
  toggleTerminals
} from './terminal-actions'
import { useApp } from './store'
import { PlusIcon, RetryButton } from './ui'

const NO_TERMINALS: TerminalInfo[] = []
/** The live screens, by terminal: kept while their tab is hidden. */
const live = new Map<string, { term: Terminal; fit: FitAddon }>()

setFocusTerminal((id) => live.get(id)?.term.focus())

/** The app's colours, read from its tokens, so the terminal matches light and dark. */
function themeNow(): Record<string, string> {
  const style = getComputedStyle(document.documentElement)
  const token = (name: string): string => style.getPropertyValue(name).trim()
  return {
    background: token('--card'),
    foreground: token('--ink'),
    cursor: token('--ink'),
    cursorAccent: token('--card'),
    selectionBackground: token('--mark')
  }
}

export function Screen({
  terminal,
  shown
}: {
  terminal: TerminalInfo
  shown: boolean
}): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!host.current) return
    let entry = live.get(terminal.id)
    if (!entry) {
      const term = new Terminal({
        fontFamily: "'Geist Mono Variable', ui-monospace, monospace",
        fontSize: 12.5,
        lineHeight: 1.2,
        cursorBlink: true,
        scrollback: 5000,
        theme: themeNow()
      })
      const fit = new FitAddon()
      term.loadAddon(fit)
      // My keys go to the shell; a command typed from a thread arrives the same way.
      term.onData((data) => void window.api.writeTerminal(terminal.id, data))
      term.onResize(({ cols, rows }) => void window.api.resizeTerminal(terminal.id, cols, rows))
      entry = { term, fit }
      live.set(terminal.id, entry)
    }
    const { term, fit } = entry
    if (!term.element) term.open(host.current)
    else host.current.appendChild(term.element)
    attachScreen(terminal.id, (data) => term.write(data))
    const resize = new ResizeObserver(() => {
      if (host.current?.offsetParent) fit.fit()
    })
    resize.observe(host.current)
    return () => {
      resize.disconnect()
      detachScreen(terminal.id)
    }
  }, [terminal.id])

  // The screen fits its new size when its tab comes to the front.
  useEffect(() => {
    if (shown) live.get(terminal.id)?.fit.fit()
  }, [shown, terminal.id])

  return (
    <div
      ref={host}
      className="absolute inset-0 px-2 pt-1.5"
      style={{ visibility: shown ? 'visible' : 'hidden' }}
      data-testid="terminal-screen"
      data-terminal-id={terminal.id}
    />
  )
}

function folderName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1) || path
}

export function TerminalPanel(): React.JSX.Element | null {
  const open = useApp((s) => s.terminalOpen)
  const height = useApp((s) => s.terminalHeight)
  const all = useApp((s) => s.terminals[s.workspaceId] ?? NO_TERMINALS)
  // The threads' own terminals show in their windows, not here.
  const terminals = useMemo(() => all.filter((t) => !t.threadId), [all])
  const active = useApp((s) => s.activeTerminal[s.workspaceId])
  const error = useApp((s) => s.terminalError.panel)

  // Where each shell is, for its tab, every few seconds while the panel shows.
  useEffect(() => {
    if (!open) return
    const timer = setInterval(() => void refreshTerminals(), 3000)
    return () => clearInterval(timer)
  }, [open])

  // Closed terminals leave the live screens.
  useEffect(() => {
    const ids = new Set(all.map((t) => t.id))
    for (const [id, entry] of live) {
      if (
        !ids.has(id) &&
        !useApp
          .getState()
          .workspaces.some((w) =>
            (useApp.getState().terminals[w.id] ?? []).some((t) => t.id === id)
          )
      ) {
        entry.term.dispose()
        live.delete(id)
      }
    }
  }, [all])

  if (!open) return null
  const startDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    const startY = event.clientY
    const startHeight = height
    const move = (e: PointerEvent): void =>
      useApp.setState({
        terminalHeight: Math.min(
          Math.max(startHeight + startY - e.clientY, 120),
          window.innerHeight - 160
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
      aria-label="Terminals"
      data-testid="terminal-panel"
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
          aria-label="Terminals"
          className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
        >
          {terminals.map((terminal) => {
            const selected = terminal.id === active
            return (
              <div
                key={terminal.id}
                role="tab"
                aria-selected={selected}
                data-testid="terminal-tab"
                className={`flex h-7 flex-none items-center gap-1 rounded-md pl-2.5 pr-1 text-[12px] ${
                  selected
                    ? 'bg-card font-semibold text-ink shadow-card'
                    : 'text-quiet hover:text-ink'
                }`}
              >
                <button
                  type="button"
                  onClick={() => showTerminal(terminal.id)}
                  title={terminal.cwd}
                >
                  {terminal.title}
                  <span
                    className="ml-1.5 font-mono font-normal text-quiet"
                    data-testid="terminal-cwd"
                  >
                    {folderName(terminal.cwd)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => closeTerminal(terminal.id)}
                  aria-label={`Close ${terminal.title}`}
                  data-testid="terminal-close"
                  className="grid size-5 place-items-center rounded text-quiet hover:bg-track hover:text-ink"
                >
                  ×
                </button>
              </div>
            )
          })}
          <button
            type="button"
            onClick={() => void newTerminal().catch(() => undefined)}
            aria-label="New terminal"
            title="New terminal"
            data-testid="terminal-new"
            className="grid size-7 flex-none place-items-center rounded-md text-quiet hover:bg-track hover:text-ink"
          >
            <PlusIcon />
          </button>
        </div>
        <button
          type="button"
          onClick={() => void toggleTerminals(false)}
          className="h-7 rounded-md px-2 text-[12px] text-quiet hover:bg-track hover:text-ink"
          data-testid="terminal-hide"
        >
          Hide
        </button>
      </div>
      <div className="relative min-h-0 flex-1">
        {terminals.map((terminal) => (
          <Screen key={terminal.id} terminal={terminal} shown={terminal.id === active} />
        ))}
        {terminals.length === 0 &&
          (error ? (
            <p className="m-0 p-4 text-[13px] text-err" data-testid="terminal-error">
              The terminal could not start: {error}
              <RetryButton onRetry={() => void newTerminal().catch(() => undefined)} />
            </p>
          ) : (
            <p className="m-0 p-4 text-[13px] text-quiet">
              No terminal in this workspace. “+” starts one.
            </p>
          ))}
      </div>
    </section>
  )
}
