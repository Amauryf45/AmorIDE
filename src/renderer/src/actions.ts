// What the window does: each function changes the store and talks to the main
// process. Components call these directly instead of passing callbacks down.

import { restoreLayouts, saveLayouts } from './layout'
import type {
  PermissionModeName,
  SessionHistory,
  SessionSummary,
  SmokeReport,
  ThreadSummary
} from '../../shared/types'
import { EMPTY_DRAFT, restore, toImages, withDraft, type Draft } from './drafts'
import { NOTE_ALONE_TEXT, folderName, runningTasks, withTaskNote } from './model'
import { forgetThreadTerminal, listenToTerminals } from './terminal-actions'
import { boardOf, frontOf, setFront, useApp, NO_FRONT, type NewThreadForm } from './store'

/** The message of an error, without the wrapping Electron adds to errors from the main process. */
export function reasonOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

const get = useApp.getState
const dispatch = (...args: Parameters<ReturnType<typeof get>['dispatch']>): void =>
  get().dispatch(...args)
const noteIn = (id: string, text: string): void =>
  dispatch({ type: 'note', id, tone: 'error', text })

let connected = false

/**
 * Reads what the window starts with and follows what changes. Called once:
 * React may mount the window twice in development.
 */
export function connect(): void {
  if (connected) return
  connected = true

  void window.api.homeDir().then((home) => useApp.setState({ home }))
  void window.api.ticketUrls().then((ticketUrls) => useApp.setState({ ticketUrls }))
  const listed = window.api.listWorkspaces().then((list) => {
    useApp.setState({ workspaces: list.workspaces, workspaceId: list.activeId })
    for (const workspace of list.workspaces) {
      void window.api
        .getTaskBoard(workspace.id)
        .then((board) =>
          useApp.setState((s) => ({ boards: { ...s.boards, [workspace.id]: board } }))
        )
      void window.api
        .taskColors(workspace.id)
        .then((colors) =>
          useApp.setState((s) => ({ colors: { ...s.colors, [workspace.id]: colors } }))
        )
    }
  })
  window.api.onTaskBoard((change) =>
    useApp.setState((s) => ({ boards: { ...s.boards, [change.workspaceId]: change.board } }))
  )
  const threadsListed = window.api
    .listThreads()
    .then((threads) => dispatch({ type: 'listed', threads }))
  // Once workspaces and threads are known: each workspace's files and terminals come back (W2).
  void Promise.all([listed, threadsListed]).then(async () => {
    await restoreLayouts(get().workspaces)
    saveLayouts()
  })
  void readUnsorted()

  window.api.onThreadEvent(({ threadId, event }) => {
    dispatch({ type: 'event', id: threadId, event, at: Date.now() })
    // An answer that arrives in the open window is read as it comes.
    if (event.kind === 'result' && frontOf(get()).thread === threadId) markSeen(threadId)
    smokeEvent(threadId, event)
  })
  window.api.onShowThread(showNotifiedThread)
  listenToTerminals()
  window.api.onSmokeRun((run) => void smokeRun(run.cwd, run.prompt, run.mode))

  // A clock: every second while a subagent runs, otherwise twice a minute.
  const tick = (): void => {
    useApp.setState({ now: Date.now() })
    const busy = get().threads.some((t) => runningTasks(t).length > 0)
    setTimeout(tick, busy ? 1000 : 30_000)
  }
  setTimeout(tick, 1000)
}

// --- Workspaces and navigation ---------------------------------------------

export function switchWorkspace(id: string): void {
  useApp.setState({ workspaceId: id, newThread: null })
  void window.api.setActiveWorkspace(id)
}

/** Opens a task from the dashboard. The thread dock then shows its threads. */
export function openTask(folder: string): void {
  setFront({ task: folder, step: undefined, showAll: false, view: 'board' })
}

/** Opens a task from one of its threads, at the thread's step: the thread's window steps aside. */
export function openTaskOf(folder: string, step: string | null): void {
  setFront({
    task: folder,
    step: step ?? undefined,
    showAll: false,
    view: 'board',
    thread: undefined
  })
}

/** Back to the dashboard: no task, no step. */
export function backToBoard(): void {
  setFront({ task: undefined, step: undefined, showAll: false })
}

/** Selects a step of the open task, or none with undefined. */
export function selectStep(step: string | undefined): void {
  setFront({ step, showAll: false })
}

export function setShowAll(showAll: boolean): void {
  setFront({ showAll })
}

export function showSessions(show: boolean): void {
  setFront({ view: show ? 'sessions' : 'board' })
  if (show) void readUnsorted()
}

/** Brings a thread up in its window. */
export function showThread(id: string): void {
  setFront({ thread: id })
  markSeen(id)
}

/** Nothing left unread in a thread, here and in what the app keeps across restarts. */
function markSeen(id: string): void {
  if (!get().threads.find((t) => t.id === id)?.unread) return
  dispatch({ type: 'seen', id })
  void window.api.markSeen(id)
}

/** A notification was clicked: its thread comes up, in its own workspace. */
function showNotifiedThread(id: string): void {
  const thread = get().threads.find((t) => t.id === id)
  if (!thread) return
  if (thread.workspaceId !== get().workspaceId) switchWorkspace(thread.workspaceId)
  showThread(id)
}

export function hideThread(): void {
  setFront({ thread: undefined })
}

/** The next thread of the workspace that needs me, after the one open. Nothing when none does. */
export function nextNeedsYou(): void {
  const state = get()
  const waiting = state.threads.filter(
    (t) => t.workspaceId === state.workspaceId && t.state === 'waiting'
  )
  if (waiting.length === 0) return
  const open = frontOf(state).thread
  const at = waiting.findIndex((t) => t.id === open)
  showThread(waiting[(at + 1) % waiting.length].id)
}

export function togglePalette(open?: boolean): void {
  useApp.setState((s) => ({ palette: open ?? !s.palette }))
}

// --- Starting threads ------------------------------------------------------

/**
 * Opens the new-thread form, about the task and step in front unless told
 * otherwise. A task given is chosen already; none given is left to choose.
 */
export function openNewThread(prefill?: Partial<NewThreadForm>): void {
  const state = get()
  const front = frontOf(state)
  const task = boardOf(state).tasks.find((t) => t.folder === front.task)
  useApp.setState({
    newThread: {
      task: prefill?.task ?? task?.id,
      step: prefill?.step ?? (task ? (front.step ?? null) : null)
    }
  })
}

export function closeNewThread(): void {
  useApp.setState({ newThread: null })
}

export function setNewThread(change: Partial<NewThreadForm>): void {
  useApp.setState((s) => (s.newThread ? { newThread: { ...s.newThread, ...change } } : {}))
}

/** Starts a thread in a folder, about the task chosen in the form. Throws with a reason fit to show. */
export async function startThread(cwd: string): Promise<void> {
  const state = get()
  const form = state.newThread
  const workspaceId = state.workspaceId
  if (!workspaceId) return
  const taskId = form?.task || null
  const stepId = taskId ? (form?.step ?? null) : null
  const task = boardOf(state).tasks.find((t) => t.id === taskId)
  const step = task?.subtasks.find((s) => s.id === stepId)
  // A thread about a task is named after it, or after its step.
  const title = step?.title ?? task?.title ?? `New thread in ${folderName(cwd)}`
  let id: string
  try {
    id = await window.api.startThread({ workspaceId, cwd, title, taskId, stepId })
  } catch (error) {
    throw new Error(reasonOf(error), { cause: error })
  }
  dispatch({ type: 'created', id, workspaceId, cwd, title, taskId, stepId, at: Date.now() })
  useApp.setState({ newThread: null, folder: cwd })
  showThread(id)
  // It starts in the mode chosen last: show it before the first turn reports it.
  void window.api.listThreads().then((all) => {
    const mode = all.find((summary) => summary.id === id)?.permissionMode
    if (mode) dispatch({ type: 'mode', id, mode })
  })
}

/** Puts a thread the main process just made into the list, without opening it. */
function listThread(summary: ThreadSummary): void {
  dispatch({ type: 'listed', threads: [summary] })
}

/**
 * A past session of a folder becomes a thread of this workspace and comes up
 * in its window, where it opens like any thread kept from an earlier run.
 */
export async function resumeSession(session: SessionSummary, dir: string): Promise<void> {
  const state = get()
  if (!state.workspaceId) return
  let summary: ThreadSummary
  try {
    summary = await window.api.importSession({
      sessionId: session.sessionId,
      workspaceId: state.workspaceId,
      dir,
      taskId: state.newThread?.task || null
    })
  } catch (error) {
    throw new Error(reasonOf(error), { cause: error })
  }
  listThread(summary)
  useApp.setState({ newThread: null })
  if (summary.workspaceId !== state.workspaceId) switchWorkspace(summary.workspaceId)
  showThread(summary.id)
  void readUnsorted()
}

// --- Unsorted sessions -----------------------------------------------------

export async function readUnsorted(): Promise<void> {
  try {
    useApp.setState({ unsorted: await window.api.unsortedSessions(), unsortedError: undefined })
  } catch (error) {
    useApp.setState({ unsortedError: reasonOf(error) })
  }
}

export async function addSession(session: SessionSummary, workspaceId: string): Promise<void> {
  try {
    listThread(await window.api.importSession({ sessionId: session.sessionId, workspaceId }))
    await readUnsorted()
  } catch (error) {
    useApp.setState({ unsortedError: reasonOf(error) })
  }
}

export async function hideSessions(sessionIds: string[]): Promise<void> {
  try {
    useApp.setState({ unsorted: await window.api.hideSessions(sessionIds) })
  } catch (error) {
    useApp.setState({ unsortedError: reasonOf(error) })
  }
}

export async function unhideSessions(): Promise<void> {
  try {
    useApp.setState({ unsorted: await window.api.unhideSessions() })
  } catch (error) {
    useApp.setState({ unsortedError: reasonOf(error) })
  }
}

// --- Threads ---------------------------------------------------------------

const opening = new Set<string>()

/**
 * Starts a thread kept from an earlier run and brings its past messages in.
 * A thread whose session changed a moment ago outside the app is held back,
 * unless `anyway` says I was told and want it open.
 */
export async function wakeThread(
  id: string,
  wasInterrupted: boolean,
  anyway = false
): Promise<void> {
  if (opening.has(id)) return
  opening.add(id)
  useApp.setState((s) => {
    const openErrors = { ...s.openErrors }
    delete openErrors[id]
    return { openErrors }
  })
  try {
    const opened = await window.api.openThread(id, anyway)
    if (opened.changedOutside !== undefined) {
      dispatch({ type: 'changedOutside', id, at: opened.changedOutside })
      return
    }
    if (opened.history) dispatch({ type: 'history', id, history: opened.history, wasInterrupted })
    else dispatch({ type: 'opened', id })
    if (opened.historyError) {
      noteIn(
        id,
        `Past messages could not be loaded: ${opened.historyError}. The thread itself still has them.`
      )
    }
  } catch (error) {
    useApp.setState((s) => ({ openErrors: { ...s.openErrors, [id]: reasonOf(error) } }))
  } finally {
    opening.delete(id)
  }
}

/** The page of messages before the ones shown. */
export async function earlierHistory(
  id: string,
  before: number
): Promise<SessionHistory | undefined> {
  try {
    return await window.api.earlierHistory(id, before)
  } catch (error) {
    noteIn(id, `Earlier messages could not be loaded: ${reasonOf(error)}`)
    return undefined
  }
}

/** Removes a thread from the list. Its conversation stays in Claude Code's history. */
export async function removeThread(id: string): Promise<void> {
  try {
    await window.api.closeThread(id)
  } catch (error) {
    noteIn(id, `The thread was not removed: ${reasonOf(error)}`)
    return
  }
  hideThread()
  forgetThreadTerminal(id)
  dispatch({ type: 'removed', id })
  useApp.setState((s) => ({ drafts: withDraft(s.drafts, id, () => EMPTY_DRAFT) }))
}

export async function renameThread(id: string, title: string): Promise<void> {
  try {
    await window.api.renameThread(id, title)
    dispatch({ type: 'renamed', id, title })
  } catch (error) {
    noteIn(id, `The thread was not renamed: ${reasonOf(error)}`)
  }
}

export async function linkTask(id: string, taskId: string | null): Promise<void> {
  try {
    await window.api.linkThread(id, taskId)
    dispatch({ type: 'linked', id, taskId })
  } catch (error) {
    noteIn(id, `The thread was not linked to the task: ${reasonOf(error)}`)
  }
}

export async function linkStep(id: string, stepId: string | null): Promise<void> {
  try {
    await window.api.linkStep(id, stepId)
    dispatch({ type: 'stepLinked', id, stepId })
  } catch (error) {
    noteIn(id, `The thread was not linked to the step: ${reasonOf(error)}`)
  }
}

export function declineLink(id: string, taskId: string): void {
  useApp.setState((s) => ({ declined: [...s.declined, `${id}:${taskId}`] }))
}

export function updateDraft(id: string, change: (current: Draft) => Draft): void {
  useApp.setState((s) => ({ drafts: withDraft(s.drafts, id, change) }))
}

/** Remembers, for the next run too, that I answered about telling Claude the task. */
export function taskNoteAnswered(id: string, taskId: string): void {
  dispatch({ type: 'taskNoteAnswered', id, taskId })
  // If keeping it fails, the question comes back once after a restart.
  window.api
    .taskNoteAnswered(id, taskId)
    .catch((error: unknown) =>
      noteIn(id, `Your answer about the task was not kept: ${reasonOf(error)}`)
    )
}

/** A message as the box gives it. `note` goes before it to tell Claude about the task. */
export interface OutgoingMessage {
  text: string
  attachments: Draft['attachments']
  note?: string
}

/**
 * Sends a message to a thread. One that cannot be sent comes back to the box,
 * unless something new was written there meanwhile.
 */
export async function send(id: string, message: OutgoingMessage): Promise<void> {
  const { text, attachments, note } = message
  // A command must stay at the very start of a message, so nothing can go
  // before it: the note is then a message of its own, and the command follows.
  const noteAlone = note !== undefined && text.startsWith('/')
  if (noteAlone) dispatch({ type: 'userMessage', id, text: NOTE_ALONE_TEXT, images: [], note })
  const shown = attachments.map((attachment) => attachment.dataUrl)
  dispatch({ type: 'userMessage', id, text, images: shown, note: noteAlone ? undefined : note })
  try {
    if (noteAlone) await window.api.send(id, withTaskNote(note, NOTE_ALONE_TEXT))
    await window.api.send(
      id,
      note && !noteAlone ? withTaskNote(note, text) : text,
      toImages(attachments)
    )
  } catch (error) {
    noteIn(id, `The message was not sent: ${reasonOf(error)}. It is back in the message box.`)
    updateDraft(id, (current) => restore(current, { text, attachments }))
  }
}

/** Stops the turn that runs. Does nothing when the thread is not busy. */
export function stop(id: string): void {
  const thread = get().threads.find((t) => t.id === id)
  if (!thread || (thread.state !== 'running' && thread.state !== 'waiting')) return
  dispatch({ type: 'stopRequested', id })
  void window.api.interrupt(id)
}

export async function changeMode(id: string, mode: PermissionModeName): Promise<void> {
  await window.api.setPermissionMode(id, mode)
  dispatch({ type: 'mode', id, mode })
}

/** Claude Code's list of models, asked once of an open thread. */
export async function loadModels(id: string): Promise<void> {
  if (get().models) return
  try {
    useApp.setState({ models: await window.api.listModels(id) })
  } catch {
    // Asked again the next time a thread opens.
  }
}

export async function changeModel(id: string, model: string | null): Promise<void> {
  try {
    await window.api.setModel(id, model)
    dispatch({ type: 'model', id, model })
  } catch (error) {
    noteIn(id, `The model was not changed: ${reasonOf(error)}`)
  }
}

export function stopTask(id: string, taskId: string): void {
  void window.api.stopTask(id, taskId)
}

// --- Tasks -----------------------------------------------------------------

/** Reads the board of the workspace in front again: after an error, or when asked. */
export async function reloadBoard(): Promise<void> {
  const workspaceId = get().workspaceId
  try {
    const board = await window.api.getTaskBoard(workspaceId)
    useApp.setState((s) => ({ boards: { ...s.boards, [workspaceId]: board } }))
  } catch (error) {
    const board = { ...boardOf(get()), tasks: [], error: reasonOf(error) }
    useApp.setState((s) => ({ boards: { ...s.boards, [workspaceId]: board } }))
  }
}

export async function setTasksDir(dir: string): Promise<void> {
  const workspaceId = get().workspaceId
  try {
    const board = await window.api.setTasksDir(workspaceId, dir)
    useApp.setState((s) => ({
      boards: { ...s.boards, [workspaceId]: board },
      fronts: {
        ...s.fronts,
        [workspaceId]: { ...(s.fronts[workspaceId] ?? NO_FRONT), task: undefined, step: undefined }
      }
    }))
  } catch (error) {
    throw new Error(reasonOf(error), { cause: error })
  }
}

/** Gives a task a colour, or its default back with null. */
export async function setTaskColor(taskId: string, color: string | null): Promise<void> {
  const workspaceId = get().workspaceId
  // Shown at once; the main process confirms with the full list.
  useApp.setState((s) => {
    const current = { ...(s.colors[workspaceId] ?? {}) }
    if (color === null) delete current[taskId]
    else current[taskId] = color
    return { colors: { ...s.colors, [workspaceId]: current } }
  })
  try {
    const colors = await window.api.setTaskColor(workspaceId, taskId, color)
    useApp.setState((s) => ({ colors: { ...s.colors, [workspaceId]: colors } }))
  } catch {
    const colors = await window.api.taskColors(workspaceId)
    useApp.setState((s) => ({ colors: { ...s.colors, [workspaceId]: colors } }))
  }
}

/** Sets the ticket link of the workspace in front; empty clears it. Throws why it was refused. */
export async function setTicketUrl(pattern: string): Promise<void> {
  try {
    const ticketUrls = await window.api.setTicketUrl(get().workspaceId, pattern)
    useApp.setState({ ticketUrls })
  } catch (error) {
    throw new Error(reasonOf(error), { cause: error })
  }
}

export function openTaskFolder(folder: string): Promise<void> {
  return window.api.openTaskFolder(get().workspaceId, folder)
}

export function readTaskFile(folder: string, file: string): Promise<string> {
  return window.api.readTaskFile(get().workspaceId, folder, file)
}

// --- Smoke run (AMORIDE_SMOKE=1) -------------------------------------------

let smoke:
  { threadId?: string; deltas: number; text: string; rawTypes: Record<string, number> } | undefined

async function smokeRun(cwd: string, prompt: string, mode?: PermissionModeName): Promise<void> {
  smoke = { deltas: 0, text: '', rawTypes: {} }
  try {
    const { activeId: workspaceId } = await window.api.listWorkspaces()
    const id = await window.api.startThread({
      workspaceId,
      cwd,
      title: 'Smoke test',
      permissionMode: mode
    })
    smoke.threadId = id
    dispatch({ type: 'created', id, workspaceId, cwd, title: 'Smoke test' })
    useApp.setState({ workspaceId })
    showThread(id)
    dispatch({ type: 'userMessage', id, text: prompt, images: [] })
    await window.api.send(id, prompt)
  } catch (error) {
    // A thread that cannot even start must fail the smoke run, not hang it.
    window.api.smokeReport({
      ok: false,
      deltas: 0,
      streamedText: '',
      resultText: reasonOf(error),
      domText: '',
      rawTypes: {}
    })
  }
}

function smokeEvent(
  threadId: string,
  event: Parameters<Parameters<typeof window.api.onThreadEvent>[0]>[0]['event']
): void {
  const run = smoke
  if (!run || run.threadId !== threadId) return
  if (event.kind === 'delta') {
    run.deltas += 1
    run.text += event.text
  } else if (event.kind === 'raw') {
    const key = event.subtype ? `${event.type}/${event.subtype}` : event.type
    run.rawTypes[key] = (run.rawTypes[key] ?? 0) + 1
  } else if (event.kind === 'result' || event.kind === 'error') {
    const ok = event.kind === 'result' && !event.isError
    const resultText = event.kind === 'result' ? event.text : event.message
    // Give React a moment to paint, so the report reflects what is on screen.
    setTimeout(() => {
      const report: SmokeReport = {
        ok,
        deltas: run.deltas,
        streamedText: run.text,
        resultText,
        domText: document.querySelector('[data-testid="messages"]')?.textContent ?? '',
        rawTypes: run.rawTypes
      }
      window.api.smokeReport(report)
    }, 300)
  }
}
