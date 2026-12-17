// What the window knows, in one Zustand store. Each part of the window reads
// only the slice it shows, through a selector, so a streamed word re-renders
// the message being written and nothing else.
//
// Threads still change through the pure reducer of model.ts: it keeps the
// objects it does not touch, which is what lets the selectors skip work.

import { create } from 'zustand'
import {
  PLAIN_SEARCH,
  type FileContent,
  type FileEntry,
  type ModelOption,
  type SearchHit,
  type SearchOptions,
  type TaskBoard,
  type TerminalInfo,
  type UnsortedSessions,
  type Workspace
} from '../../shared/types'
import type { Draft } from './drafts'
import { reducer, type Action, type ThreadView } from './model'

/** What is in front in a workspace. */
export interface Front {
  /** The task opened from the dashboard, by its folder (ids can repeat, folders cannot). */
  task?: string
  /** The step selected in that task, by its id. */
  step?: string
  /** The thread whose window is open over the rest. */
  thread?: string
  /** The dashboard, the files, or the list of sessions to sort. */
  view: 'board' | 'files' | 'sessions'
  /** True when the thread dock shows every thread although a task is open. */
  showAll: boolean
}

/** The workspace forms. A preview shows what a mapping from a thread finds in its folder. */
export type WorkspaceDialog =
  | { kind: 'new' }
  | { kind: 'rename' }
  | { kind: 'reading' }
  | { kind: 'hide' }
  | { kind: 'preview'; folder: string; mapping: unknown }

export const NO_FRONT: Front = { view: 'board', showAll: false }
export const NO_BOARD: TaskBoard = { dir: null, tasks: [] }
const NO_COLORS: Record<string, string> = {}

/** The files of a workspace, as shown: one folder at a time, its tree, its open files. */
export interface FilesFront {
  /** The folder shown. */
  root?: string
  /** The folders open in the tree, by full path. */
  expanded: string[]
  /** The files open as tabs, by full path. */
  tabs: string[]
  /** The tab in front. */
  active?: string
  /** Markdown files shown as their raw text instead of rendered. */
  raw: string[]
  /** The line to bring into view in the active file, once. */
  line?: { path: string; line: number }
  /** The search typed, how to read it, and what it found. */
  query: string
  options: SearchOptions
  /** True while the include and exclude fields show. Hidden, they still apply. */
  filtersShown: boolean
  results?: { hits: SearchHit[]; more: boolean; error?: string }
  /** True while a search runs: a large repo can take seconds to read. */
  searching?: boolean
}

export const NO_FILES: FilesFront = {
  expanded: [],
  tabs: [],
  raw: [],
  query: '',
  options: PLAIN_SEARCH,
  filtersShown: false
}

/** The new-thread form, while it is open. */
export interface NewThreadForm {
  /** The task chosen: an id, '' for no task, undefined while not chosen. */
  task: string | undefined
  /** The step of that task, or null for the whole task. */
  step: string | null
}

export interface AppState {
  threads: ThreadView[]
  workspaces: Workspace[]
  /** The workspace in front. Everything shown belongs to it. */
  workspaceId: string
  fronts: Record<string, Front>
  boards: Record<string, TaskBoard>
  /** The colours I gave tasks, per workspace, by task id. */
  colors: Record<string, Record<string, string>>
  /** How a ticket id becomes a link, per workspace: `{id}` stands for the id. */
  ticketUrls: Record<string, string | null>
  /** True while the form for the ticket link is open. */
  editingTicketUrl: boolean
  /** The workspace form open, if any: new, rename, how tasks are read, put away, or a mapping to preview. */
  workspaceDialog: WorkspaceDialog | null
  home: string
  /** The folder of the last thread started, offered for the next one. */
  folder: string
  /** A clock for "5 min ago" and the running time of subagents. */
  now: number
  unsorted?: UnsortedSessions
  unsortedError?: string
  /** Links offered and turned down, as "thread:task". Kept until the app closes. */
  declined: string[]
  /** Why a thread kept from an earlier run could not be opened, per thread. */
  openErrors: Record<string, string>
  /** What is written in each thread and not sent yet. In the window only, never on disk. */
  drafts: Record<string, Draft>
  newThread: NewThreadForm | null
  palette: boolean
  /** True while the form to change the tasks folder is open. */
  changingFolder: boolean
  /** The files shown in each workspace. */
  files: Record<string, FilesFront>
  /** The folders each workspace can show, most used first. */
  fileRoots: Record<string, string[]>
  /** What each folder holds, as last read, or why it could not be read. */
  listings: Record<string, FileEntry[] | { error: string }>
  /** Each open file, as last read, or why it could not be read. */
  contents: Record<string, FileContent | { error: string }>
  /** Paths mentioned in threads, by folder and path: true when they are files of the workspace. */
  knownFiles: Record<string, boolean>
  /** The terminals of each workspace, and the one in front. */
  terminals: Record<string, TerminalInfo[]>
  activeTerminal: Record<string, string>
  /** True while the terminal panel shows, and how tall it is. */
  terminalOpen: boolean
  terminalHeight: number
  /** The threads whose own terminal shows at the bottom of their window, and how tall it is. */
  threadTerminalOpen: Record<string, boolean>
  threadTerminalHeight: number
  /** Why a terminal could not start: "panel" for the workspace's, else by thread. */
  terminalError: Record<string, string>
  /** The tab in front in each thread's terminals. */
  activeThreadTerminal: Record<string, string>
  /** The models Claude Code offers, once a thread has said. */
  models: ModelOption[] | null
  /** A command from a thread waiting for its placeholders to be filled. Values never land here. */
  pendingCommand: { command: string; cwd: string; threadId?: string } | null
  dispatch: (action: Action) => void
}

export const useApp = create<AppState>()((set) => ({
  threads: [],
  workspaces: [],
  workspaceId: '',
  fronts: {},
  boards: {},
  colors: {},
  ticketUrls: {},
  editingTicketUrl: false,
  workspaceDialog: null,
  home: '',
  folder: '',
  now: Date.now(),
  declined: [],
  openErrors: {},
  drafts: {},
  newThread: null,
  palette: false,
  changingFolder: false,
  files: {},
  fileRoots: {},
  listings: {},
  contents: {},
  knownFiles: {},
  terminals: {},
  activeTerminal: {},
  terminalOpen: false,
  terminalHeight: 280,
  threadTerminalOpen: {},
  threadTerminalHeight: 240,
  activeThreadTerminal: {},
  terminalError: {},
  pendingCommand: null,
  models: null,
  dispatch: (action) => set((state) => ({ threads: reducer(state.threads, action) }))
}))

export function frontOf(state: AppState): Front {
  return state.fronts[state.workspaceId] ?? NO_FRONT
}

export function filesOf(state: AppState): FilesFront {
  return state.files[state.workspaceId] ?? NO_FILES
}

/** Changes what the workspace in front shows of its files. */
export function setFiles(change: Partial<FilesFront>): void {
  useApp.setState((state) => ({
    files: { ...state.files, [state.workspaceId]: { ...filesOf(state), ...change } }
  }))
}

export function boardOf(state: AppState): TaskBoard {
  return state.boards[state.workspaceId] ?? NO_BOARD
}

export function colorsOf(state: AppState): Record<string, string> {
  return state.colors[state.workspaceId] ?? NO_COLORS
}

/** Changes what is in front in the workspace in front. */
export function setFront(change: Partial<Front>): void {
  useApp.setState((state) => ({
    fronts: { ...state.fronts, [state.workspaceId]: { ...frontOf(state), ...change } }
  }))
}

/** The link to a ticket in the workspace in front, when there is a way to make one. */
export const ticketUrlOf = (state: AppState): string | null =>
  state.ticketUrls[state.workspaceId] ?? null

export const useFront = (): Front => useApp(frontOf)
export const useBoard = (): TaskBoard => useApp(boardOf)
export const useColors = (): Record<string, string> => useApp(colorsOf)
export const useThread = (id: string | undefined): ThreadView | undefined =>
  useApp((state) => (id === undefined ? undefined : state.threads.find((t) => t.id === id)))
