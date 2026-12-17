// What the window does with workspaces beyond switching: make one on a folder,
// rename it, change how it reads its tasks, put it away, and start a mapping
// thread that asks Claude how a repo keeps its tasks.

import type { MappingChoice, WorkspaceList } from '../../shared/types'
import { reasonOf, showThread } from './actions'
import { mappingPrompt } from './mapping-guide'
import { folderName } from './model'
import { useApp, type WorkspaceDialog } from './store'

const get = useApp.getState

export function openWorkspaceDialog(dialog: WorkspaceDialog | null): void {
  useApp.setState({ workspaceDialog: dialog })
}

/** Reads a workspace's board and colours, for one just made. */
function loadWorkspace(workspaceId: string): void {
  void window.api
    .getTaskBoard(workspaceId)
    .then((board) => useApp.setState((s) => ({ boards: { ...s.boards, [workspaceId]: board } })))
  void window.api
    .taskColors(workspaceId)
    .then((colors) => useApp.setState((s) => ({ colors: { ...s.colors, [workspaceId]: colors } })))
}

function listed(list: WorkspaceList): void {
  useApp.setState({ workspaces: list.workspaces, workspaceId: list.activeId, newThread: null })
}

/** Makes a workspace on a folder and puts it in front. Throws with a reason fit to show. */
export async function createWorkspace(
  name: string,
  folder: string,
  choice: MappingChoice
): Promise<void> {
  try {
    const list = await window.api.addWorkspace(name, folder, choice)
    listed(list)
    loadWorkspace(list.activeId)
    openWorkspaceDialog(null)
  } catch (error) {
    throw new Error(reasonOf(error), { cause: error })
  }
}

export async function renameWorkspace(name: string): Promise<void> {
  try {
    const workspaces = await window.api.renameWorkspace(get().workspaceId, name)
    useApp.setState({ workspaces })
    openWorkspaceDialog(null)
  } catch (error) {
    throw new Error(reasonOf(error), { cause: error })
  }
}

/** Puts the workspace in front away; the one in front before it comes back. */
export async function hideWorkspace(): Promise<void> {
  try {
    const list = await window.api.hideWorkspace(get().workspaceId)
    listed(list)
    openWorkspaceDialog(null)
  } catch (error) {
    throw new Error(reasonOf(error), { cause: error })
  }
}

/** Changes how a workspace reads its tasks; its board is read again at once. */
export async function setReading(workspaceId: string, choice: MappingChoice): Promise<void> {
  try {
    const { workspaces, board } = await window.api.setWorkspaceMapping(workspaceId, choice)
    useApp.setState((s) => ({ workspaces, boards: { ...s.boards, [workspaceId]: board } }))
    openWorkspaceDialog(null)
  } catch (error) {
    throw new Error(reasonOf(error), { cause: error })
  }
}

/**
 * Starts a thread, in the workspace in front, that reads a repo and answers
 * with a mapping. Its reply gets a "Preview" button on the mapping.
 */
export async function startMappingThread(folder: string): Promise<void> {
  const workspaceId = get().workspaceId
  const title = `Map ${folderName(folder)} for the board`
  let id: string
  try {
    id = await window.api.startThread({ workspaceId, cwd: folder, title })
  } catch (error) {
    throw new Error(reasonOf(error), { cause: error })
  }
  get().dispatch({
    type: 'created',
    id,
    workspaceId,
    cwd: folder,
    title,
    taskId: null,
    stepId: null,
    at: Date.now()
  })
  openWorkspaceDialog(null)
  showThread(id)
  const text = mappingPrompt(folder)
  get().dispatch({ type: 'userMessage', id, text, images: [] })
  try {
    await window.api.send(id, text)
  } catch (error) {
    get().dispatch({
      type: 'note',
      id,
      tone: 'error',
      text: `The mapping request was not sent: ${reasonOf(error)}`
    })
  }
}
