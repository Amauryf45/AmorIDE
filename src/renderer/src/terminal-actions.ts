// What the window does with terminals: open the panel, start and close them,
// and type a command from a thread into one. A thread can have its own
// terminal, at the bottom of its window: its commands go there. The xterm
// screens live in TerminalPanel; what the shells print is kept here until a
// screen shows it.

import type { TerminalInfo } from '../../shared/types'
import { reasonOf } from './actions'
import { placeholdersIn } from './placeholders'
import { filesOf, frontOf, useApp } from './store'

const get = useApp.getState

/** What a terminal printed before its screen was ready, by terminal. */
const waiting = new Map<string, string[]>()
/** The screen of each terminal, once shown: where what it prints goes. */
const screens = new Map<string, (data: string) => void>()

export function attachScreen(id: string, write: (data: string) => void): void {
  screens.set(id, write)
  for (const chunk of waiting.get(id) ?? []) write(chunk)
  waiting.delete(id)
}

export function detachScreen(id: string): void {
  screens.delete(id)
}

/** Listens to every terminal. Called once, when the window starts. */
export function listenToTerminals(): void {
  window.api.onTerminalData(({ id, data }) => {
    const screen = screens.get(id)
    if (screen) screen(data)
    else waiting.set(id, [...(waiting.get(id) ?? []), data])
  })
  window.api.onTerminalExit(({ id }) => {
    screens.delete(id)
    waiting.delete(id)
    useApp.setState((s) => {
      const terminals: typeof s.terminals = {}
      for (const [workspace, list] of Object.entries(s.terminals))
        terminals[workspace] = list.filter((t) => t.id !== id)
      return { terminals }
    })
  })
}

/** The folder a new terminal starts in: the files shown, else the thread open, else my home. */
function defaultFolder(): string | null {
  const state = get()
  const front = frontOf(state)
  if (front.view === 'files' && filesOf(state).root) return filesOf(state).root ?? null
  const thread = state.threads.find((t) => t.id === front.thread)
  return thread?.cwd ?? null
}

/** Adds a terminal to its workspace's list, once. */
function keep(terminal: TerminalInfo): void {
  useApp.setState((s) => {
    const list = s.terminals[terminal.workspaceId] ?? []
    if (list.some((t) => t.id === terminal.id)) return {}
    return { terminals: { ...s.terminals, [terminal.workspaceId]: [...list, terminal] } }
  })
}

/** Notes why a terminal could not start, for the panel or a thread to show with "Try again". */
function failed(key: string, error: unknown): Error {
  const reason = reasonOf(error)
  useApp.setState((s) => ({ terminalError: { ...s.terminalError, [key]: reason } }))
  return new Error(reason, { cause: error })
}

function started(key: string): void {
  if (get().terminalError[key] === undefined) return
  useApp.setState((s) => {
    const terminalError = { ...s.terminalError }
    delete terminalError[key]
    return { terminalError }
  })
}

export async function newTerminal(cwd: string | null = defaultFolder()): Promise<string> {
  const workspaceId = get().workspaceId
  let terminal: TerminalInfo
  try {
    terminal = await window.api.createTerminal(workspaceId, cwd, 100, 30)
  } catch (error) {
    useApp.setState({ terminalOpen: true })
    throw failed('panel', error)
  }
  started('panel')
  keep(terminal)
  useApp.setState((s) => ({
    terminalOpen: true,
    activeTerminal: { ...s.activeTerminal, [workspaceId]: terminal.id }
  }))
  return terminal.id
}

/** Shows or hides the panel. Shown with no terminal yet, it starts one. */
export async function toggleTerminals(open = !get().terminalOpen): Promise<void> {
  useApp.setState({ terminalOpen: open })
  const workspaceId = get().workspaceId
  const own = (get().terminals[workspaceId] ?? []).filter((t) => !t.threadId)
  // A shell that cannot start is said in the panel, with "Try again".
  if (open && own.length === 0) await newTerminal().catch(() => undefined)
}

/** The terminal in front of a thread: its tab in front, else its first, else a new one. */
async function threadTerminal(threadId: string): Promise<string> {
  const state = get()
  const active = state.activeThreadTerminal[threadId]
  const mine = Object.values(state.terminals)
    .flat()
    .filter((t) => t.threadId === threadId)
  const existing = mine.find((t) => t.id === active) ?? mine[0]
  if (existing) {
    showThreadTerminal(threadId, existing.id)
    return existing.id
  }
  return newThreadTerminal(threadId)
}

/** Starts another terminal for a thread, in its folder, and brings it to the front. */
export async function newThreadTerminal(threadId: string): Promise<string> {
  const thread = get().threads.find((t) => t.id === threadId)
  if (!thread) throw new Error('This thread is gone.')
  let terminal: TerminalInfo
  try {
    terminal = await window.api.createTerminal(thread.workspaceId, thread.cwd, 100, 12, threadId)
  } catch (error) {
    useApp.setState((s) => ({ threadTerminalOpen: { ...s.threadTerminalOpen, [threadId]: true } }))
    throw failed(threadId, error)
  }
  started(threadId)
  keep(terminal)
  showThreadTerminal(threadId, terminal.id)
  useApp.setState((s) => ({ threadTerminalOpen: { ...s.threadTerminalOpen, [threadId]: true } }))
  return terminal.id
}

export function showThreadTerminal(threadId: string, id: string): void {
  useApp.setState((s) => ({ activeThreadTerminal: { ...s.activeThreadTerminal, [threadId]: id } }))
  focusTerminal(id)
}

/** Shows or hides a thread's own terminal, at the bottom of its window. */
export async function toggleThreadTerminal(
  threadId: string,
  open = !get().threadTerminalOpen[threadId]
): Promise<void> {
  useApp.setState((s) => ({
    threadTerminalOpen: { ...s.threadTerminalOpen, [threadId]: open }
  }))
  if (!open) return
  await threadTerminal(threadId).catch(() => undefined)
}

export function showTerminal(id: string): void {
  useApp.setState((s) => ({ activeTerminal: { ...s.activeTerminal, [s.workspaceId]: id } }))
}

export function closeTerminal(id: string): void {
  void window.api.closeTerminal(id)
  useApp.setState((s) => {
    const all = s.terminals[s.workspaceId] ?? []
    const closing = all.find((t) => t.id === id)
    const list = all.filter((t) => t.id !== id)
    const threadId = closing?.threadId
    if (threadId) {
      // The thread's next tab comes to the front; with none left, the strip leaves its window.
      const left = list.filter((t) => t.threadId === threadId)
      const front =
        s.activeThreadTerminal[threadId] === id ? left.at(-1)?.id : s.activeThreadTerminal[threadId]
      return {
        terminals: { ...s.terminals, [s.workspaceId]: list },
        activeThreadTerminal: { ...s.activeThreadTerminal, [threadId]: front ?? '' },
        threadTerminalOpen: { ...s.threadTerminalOpen, [threadId]: left.length > 0 }
      }
    }
    const own = list.filter((t) => !t.threadId)
    const active =
      s.activeTerminal[s.workspaceId] === id ? own.at(-1)?.id : s.activeTerminal[s.workspaceId]
    return {
      terminals: { ...s.terminals, [s.workspaceId]: list },
      activeTerminal: { ...s.activeTerminal, [s.workspaceId]: active ?? '' }
    }
  })
}

/** Forgets a removed thread's terminals: the app already closed their shells. */
export function forgetThreadTerminal(threadId: string): void {
  useApp.setState((s) => {
    const terminals: typeof s.terminals = {}
    for (const [workspace, list] of Object.entries(s.terminals))
      terminals[workspace] = list.filter((t) => t.threadId !== threadId)
    const threadTerminalOpen = { ...s.threadTerminalOpen }
    delete threadTerminalOpen[threadId]
    const activeThreadTerminal = { ...s.activeThreadTerminal }
    delete activeThreadTerminal[threadId]
    return { terminals, threadTerminalOpen, activeThreadTerminal }
  })
}

/** Reads again where each terminal's shell is, for the tabs. */
export async function refreshTerminals(): Promise<void> {
  const workspaceId = get().workspaceId
  const list = await window.api.listTerminals(workspaceId)
  useApp.setState((s) => ({ terminals: { ...s.terminals, [workspaceId]: list } }))
}

/**
 * A command from a thread: typed into the thread's terminal in front, at the
 * bottom of its window (one started in the thread's folder if none), with a
 * `cd` first when its shell is elsewhere, and never run. Without a thread, it
 * goes to the terminal in front of the panel. A command with placeholders asks
 * for their values first.
 */
export async function sendToTerminal(
  command: string,
  cwd: string,
  threadId?: string
): Promise<void> {
  if (placeholdersIn(command).length > 0) {
    useApp.setState({ pendingCommand: { command, cwd, threadId } })
    return
  }
  await typeCommand(command, cwd, threadId)
}

/** Types a command, its placeholders already filled. The values are not kept anywhere. */
export async function typeCommand(command: string, cwd: string, threadId?: string): Promise<void> {
  let id: string
  if (threadId) {
    id = await threadTerminal(threadId)
    useApp.setState((s) => ({
      threadTerminalOpen: { ...s.threadTerminalOpen, [threadId]: true }
    }))
  } else {
    const state = get()
    const active = state.activeTerminal[state.workspaceId]
    const exists = (state.terminals[state.workspaceId] ?? []).some(
      (t) => t.id === active && !t.threadId
    )
    id = exists ? active : await newTerminal(cwd)
    useApp.setState({ terminalOpen: true })
  }
  try {
    await window.api.typeInTerminal(id, command, cwd)
  } catch (error) {
    throw new Error(reasonOf(error), { cause: error })
  }
  focusTerminal(id)
}

/** Puts the keyboard in a terminal's screen. Set by the panel. */
export let focusTerminal: (id: string) => void = () => undefined
export function setFocusTerminal(focus: (id: string) => void): void {
  focusTerminal = focus
}
