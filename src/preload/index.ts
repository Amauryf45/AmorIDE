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
  listThreads: () => ipcRenderer.invoke('thread:list'),
  startThread: (request) => ipcRenderer.invoke('thread:start', request),
  openThread: (threadId, anyway) => ipcRenderer.invoke('thread:open', threadId, anyway),
  earlierHistory: (threadId, before) => ipcRenderer.invoke('thread:earlier', threadId, before),
  closeThread: (threadId) => ipcRenderer.invoke('thread:close', threadId),
  send: (threadId, text, images) => ipcRenderer.invoke('thread:send', threadId, text, images),
  stopTask: (threadId, taskId) => ipcRenderer.invoke('thread:stopTask', threadId, taskId),
  interrupt: (threadId) => ipcRenderer.invoke('thread:interrupt', threadId),
  setPermissionMode: (threadId, mode) => ipcRenderer.invoke('thread:mode', threadId, mode),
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
