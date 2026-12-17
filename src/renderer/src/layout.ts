// Each workspace's layout, kept across a restart (W2): the files view (folder,
// open tabs, open folders) and the folders its terminals were in, the panel's
// and each thread's. Saved a moment after it changes; put back once, when the
// window starts. Never anything typed in a terminal.

import type { TerminalInfo, Workspace, WorkspaceLayout } from '../../shared/types'
import { NO_FILES, useApp, type AppState } from './store'

const get = useApp.getState

/** The layout of a workspace, as the window holds it now. */
export function layoutOf(state: AppState, workspaceId: string): WorkspaceLayout {
  const files = state.files[workspaceId]
  const all = state.terminals[workspaceId] ?? []
  const own = all.filter((t) => !t.threadId)
  const activeIndex = own.findIndex((t) => t.id === state.activeTerminal[workspaceId])
  const threadTerminals: NonNullable<WorkspaceLayout['threadTerminals']> = {}
  for (const terminal of all) {
    if (!terminal.threadId) continue
    const entry = (threadTerminals[terminal.threadId] ??= {
      cwds: [],
      open: state.threadTerminalOpen[terminal.threadId] ?? false
    })
    entry.cwds.push(terminal.cwd)
  }
  return {
    files: files
      ? { root: files.root, tabs: files.tabs, active: files.active, expanded: files.expanded }
      : undefined,
    terminals: {
      cwds: own.map((t) => t.cwd),
      active: Math.max(activeIndex, 0),
      open: state.terminalOpen && state.workspaceId === workspaceId
    },
    threadTerminals
  }
}

/** Puts back what each workspace kept: files at once, terminals started again in their folders. */
export async function restoreLayouts(workspaces: Workspace[]): Promise<void> {
  await Promise.all(workspaces.map((w) => restoreOne(w.id)))
}

async function restoreOne(workspaceId: string): Promise<void> {
  const layout = await window.api.layout(workspaceId).catch(() => ({}) as WorkspaceLayout)
  if (layout.files) {
    const { root, tabs, active, expanded } = layout.files
    useApp.setState((s) => ({
      files: { ...s.files, [workspaceId]: { ...NO_FILES, root, tabs, active, expanded } }
    }))
  }
  const started: TerminalInfo[] = []
  const start = async (cwd: string, threadId: string | null): Promise<TerminalInfo | undefined> => {
    try {
      const terminal = await window.api.createTerminal(workspaceId, cwd, 100, 30, threadId)
      started.push(terminal)
      return terminal
    } catch {
      // A terminal that cannot start again is left out; the others still come back.
      return undefined
    }
  }
  const own: (TerminalInfo | undefined)[] = []
  for (const cwd of layout.terminals?.cwds ?? []) own.push(await start(cwd, null))
  const threads = new Set(get().threads.map((t) => t.id))
  const openThreads: Record<string, boolean> = {}
  for (const [threadId, entry] of Object.entries(layout.threadTerminals ?? {})) {
    // The terminals of a thread removed since are not started again.
    if (!threads.has(threadId)) continue
    for (const cwd of entry.cwds) await start(cwd, threadId)
    if (entry.open) openThreads[threadId] = true
  }
  const front = own[layout.terminals?.active ?? 0] ?? own.find(Boolean)
  useApp.setState((s) => ({
    terminals: { ...s.terminals, [workspaceId]: [...(s.terminals[workspaceId] ?? []), ...started] },
    activeTerminal: front ? { ...s.activeTerminal, [workspaceId]: front.id } : s.activeTerminal,
    threadTerminalOpen: { ...s.threadTerminalOpen, ...openThreads },
    terminalOpen:
      s.terminalOpen || (s.workspaceId === workspaceId && (layout.terminals?.open ?? false))
  }))
}

/** Saves each workspace's layout a moment after it changes. Started after the restore. */
export function saveLayouts(): () => void {
  const last = new Map<string, string>()
  for (const workspace of get().workspaces)
    last.set(workspace.id, JSON.stringify(layoutOf(get(), workspace.id)))
  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = (): void => {
    for (const workspace of get().workspaces) {
      const layout = layoutOf(get(), workspace.id)
      const text = JSON.stringify(layout)
      if (last.get(workspace.id) === text) continue
      last.set(workspace.id, text)
      void window.api.saveLayout(workspace.id, layout).catch(() => undefined)
    }
  }
  const stop = useApp.subscribe((state, before) => {
    if (
      state.files === before.files &&
      state.terminals === before.terminals &&
      state.activeTerminal === before.activeTerminal &&
      state.terminalOpen === before.terminalOpen &&
      state.threadTerminalOpen === before.threadTerminalOpen
    )
      return
    clearTimeout(timer)
    timer = setTimeout(flush, 300)
  })
  return () => {
    clearTimeout(timer)
    stop()
  }
}
