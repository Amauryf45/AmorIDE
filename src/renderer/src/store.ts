// What the window knows, in one Zustand store. Each part of the window reads
// only the slice it shows, through a selector, so a streamed word re-renders
// the message being written and nothing else.
//
// Threads still change through the pure reducer of model.ts: it keeps the
// objects it does not touch, which is what lets the selectors skip work.

import { create } from 'zustand'
import type { TaskBoard, UnsortedSessions, Workspace } from '../../shared/types'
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
  /** The dashboard, or the list of sessions to sort. */
  view: 'board' | 'sessions'
  /** True when the thread dock shows every thread although a task is open. */
  showAll: boolean
}

export const NO_FRONT: Front = { view: 'board', showAll: false }
export const NO_BOARD: TaskBoard = { dir: null, tasks: [] }
const NO_COLORS: Record<string, string> = {}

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
  home: '',
  folder: '',
  now: Date.now(),
  declined: [],
  openErrors: {},
  drafts: {},
  newThread: null,
  palette: false,
  changingFolder: false,
  dispatch: (action) => set((state) => ({ threads: reducer(state.threads, action) }))
}))

export function frontOf(state: AppState): Front {
  return state.fronts[state.workspaceId] ?? NO_FRONT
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
