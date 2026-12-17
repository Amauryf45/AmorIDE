import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import type { AmorApi, SmokeRun, TaskBoardChange, ThreadEventEnvelope } from '../shared/types'

// The bridge between the sandboxed UI and the main process.
// The UI can call these functions and nothing else.
const api: AmorApi = {
  homeDir: () => ipcRenderer.invoke('app:homeDir'),
  pickFolder: () => ipcRenderer.invoke('app:pickFolder'),
  listWorkspaces: () => ipcRenderer.invoke('workspaces:list'),
  setActiveWorkspace: (workspaceId) => ipcRenderer.invoke('workspaces:setActive', workspaceId),
  addWorkspace: (name, folder, choice) =>
    ipcRenderer.invoke('workspaces:add', name, folder, choice),
  renameWorkspace: (workspaceId, name) =>
    ipcRenderer.invoke('workspaces:rename', workspaceId, name),
  hideWorkspace: (workspaceId) => ipcRenderer.invoke('workspaces:hide', workspaceId),
  setWorkspaceMapping: (workspaceId, choice) =>
    ipcRenderer.invoke('workspaces:setMapping', workspaceId, choice),
  previewMapping: (folder, mapping) => ipcRenderer.invoke('mapping:preview', folder, mapping),
  layout: (workspaceId) => ipcRenderer.invoke('layout:get', workspaceId),
  saveLayout: (workspaceId, layout) => ipcRenderer.invoke('layout:set', workspaceId, layout),
  listThreads: () => ipcRenderer.invoke('thread:list'),
  startThread: (request) => ipcRenderer.invoke('thread:start', request),
  openThread: (threadId, anyway) => ipcRenderer.invoke('thread:open', threadId, anyway),
  earlierHistory: (threadId, before) => ipcRenderer.invoke('thread:earlier', threadId, before),
  closeThread: (threadId) => ipcRenderer.invoke('thread:close', threadId),
  send: (threadId, text, images) => ipcRenderer.invoke('thread:send', threadId, text, images),
  stopTask: (threadId, taskId) => ipcRenderer.invoke('thread:stopTask', threadId, taskId),
  interrupt: (threadId) => ipcRenderer.invoke('thread:interrupt', threadId),
  setPermissionMode: (threadId, mode) => ipcRenderer.invoke('thread:mode', threadId, mode),
  listModels: (threadId) => ipcRenderer.invoke('thread:models', threadId),
  setModel: (threadId, model) => ipcRenderer.invoke('thread:model', threadId, model),
  resolveApproval: (threadId, requestId, decision) =>
    ipcRenderer.invoke('thread:approval', threadId, requestId, decision),
  listSessions: (dir) => ipcRenderer.invoke('sessions:list', dir),
  unsortedSessions: () => ipcRenderer.invoke('sessions:unsorted'),
  importSession: (request) => ipcRenderer.invoke('sessions:import', request),
  hideSessions: (sessionIds) => ipcRenderer.invoke('sessions:hide', sessionIds),
  unhideSessions: () => ipcRenderer.invoke('sessions:unhide'),
  onThreadEvent: (listener) => {
    const wrapped = (_event: IpcRendererEvent, envelope: ThreadEventEnvelope): void =>
      listener(envelope)
    ipcRenderer.on('thread:event', wrapped)
    return () => ipcRenderer.removeListener('thread:event', wrapped)
  },
  onShowThread: (listener) => {
    const wrapped = (_event: IpcRendererEvent, threadId: string): void => listener(threadId)
    ipcRenderer.on('thread:show', wrapped)
    return () => ipcRenderer.removeListener('thread:show', wrapped)
  },
  createTerminal: (workspaceId, cwd, cols, rows, threadId = null) =>
    ipcRenderer.invoke('terminal:create', workspaceId, cwd, cols, rows, threadId),
  listTerminals: (workspaceId) => ipcRenderer.invoke('terminal:list', workspaceId),
  writeTerminal: (id, data) => ipcRenderer.invoke('terminal:write', id, data),
  resizeTerminal: (id, cols, rows) => ipcRenderer.invoke('terminal:resize', id, cols, rows),
  typeInTerminal: (id, command, folder) => ipcRenderer.invoke('terminal:type', id, command, folder),
  closeTerminal: (id) => ipcRenderer.invoke('terminal:close', id),
  onTerminalData: (listener) => {
    const wrapped = (_event: IpcRendererEvent, message: { id: string; data: string }): void =>
      listener(message)
    ipcRenderer.on('terminal:data', wrapped)
    return () => ipcRenderer.removeListener('terminal:data', wrapped)
  },
  onTerminalExit: (listener) => {
    const wrapped = (_event: IpcRendererEvent, message: { id: string; code: number }): void =>
      listener(message)
    ipcRenderer.on('terminal:exit', wrapped)
    return () => ipcRenderer.removeListener('terminal:exit', wrapped)
  },
  fileRoots: (workspaceId) => ipcRenderer.invoke('files:roots', workspaceId),
  addFileRoot: (workspaceId) => ipcRenderer.invoke('files:addRoot', workspaceId),
  listFolder: (dir) => ipcRenderer.invoke('files:list', dir),
  readFile: (path) => ipcRenderer.invoke('files:read', path),
  searchFiles: (root, query, options) => ipcRenderer.invoke('files:search', root, query, options),
  allFiles: (root) => ipcRenderer.invoke('files:all', root),
  existingFiles: (paths, cwd) => ipcRenderer.invoke('files:existing', paths, cwd),
  revealFile: (path) => ipcRenderer.invoke('files:reveal', path),
  watchFiles: (root) => ipcRenderer.invoke('files:watch', root),
  onFilesChanged: (listener) => {
    const wrapped = (_event: IpcRendererEvent, root: string): void => listener(root)
    ipcRenderer.on('files:changed', wrapped)
    return () => ipcRenderer.removeListener('files:changed', wrapped)
  },
  markSeen: (threadId) => ipcRenderer.invoke('thread:seen', threadId),
  renameThread: (threadId, title) => ipcRenderer.invoke('thread:rename', threadId, title),
  linkThread: (threadId, taskId) => ipcRenderer.invoke('thread:link', threadId, taskId),
  linkStep: (threadId, stepId) => ipcRenderer.invoke('thread:linkStep', threadId, stepId),
  ticketUrls: () => ipcRenderer.invoke('workspaces:ticketUrls'),
  setTicketUrl: (workspaceId, pattern) =>
    ipcRenderer.invoke('workspaces:setTicketUrl', workspaceId, pattern),
  taskColors: (workspaceId) => ipcRenderer.invoke('tasks:colors', workspaceId),
  setTaskColor: (workspaceId, taskId, color) =>
    ipcRenderer.invoke('tasks:setColor', workspaceId, taskId, color),
  openTaskFolder: (workspaceId, folder) =>
    ipcRenderer.invoke('tasks:openFolder', workspaceId, folder),
  taskNoteAnswered: (threadId, taskId) => ipcRenderer.invoke('thread:taskNote', threadId, taskId),
  getTaskBoard: (workspaceId) => ipcRenderer.invoke('tasks:get', workspaceId),
  setTasksDir: (workspaceId, dir) => ipcRenderer.invoke('tasks:setDir', workspaceId, dir),
  readTaskFile: (workspaceId, folder, file) =>
    ipcRenderer.invoke('tasks:read', workspaceId, folder, file),
  onTaskBoard: (listener) => {
    const wrapped = (_event: IpcRendererEvent, change: TaskBoardChange): void => listener(change)
    ipcRenderer.on('tasks:changed', wrapped)
    return () => ipcRenderer.removeListener('tasks:changed', wrapped)
  },
  onSmokeRun: (listener) => {
    ipcRenderer.once('smoke:run', (_event, run: SmokeRun) => listener(run))
  },
  smokeReport: (report) => ipcRenderer.send('smoke:report', report)
}

contextBridge.exposeInMainWorld('api', api)
