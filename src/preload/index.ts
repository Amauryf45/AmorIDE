import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import type { AmorApi, SmokeRun, TaskBoard, ThreadEventEnvelope } from '../shared/types'

// The bridge between the sandboxed UI and the main process.
// The UI can call these functions and nothing else.
const api: AmorApi = {
  homeDir: () => ipcRenderer.invoke('app:homeDir'),
  pickFolder: () => ipcRenderer.invoke('app:pickFolder'),
  listThreads: () => ipcRenderer.invoke('thread:list'),
  startThread: (options) => ipcRenderer.invoke('thread:start', options),
  openThread: (threadId) => ipcRenderer.invoke('thread:open', threadId),
  closeThread: (threadId) => ipcRenderer.invoke('thread:close', threadId),
  send: (threadId, text, images) => ipcRenderer.invoke('thread:send', threadId, text, images),
  stopTask: (threadId, taskId) => ipcRenderer.invoke('thread:stopTask', threadId, taskId),
  interrupt: (threadId) => ipcRenderer.invoke('thread:interrupt', threadId),
  setPermissionMode: (threadId, mode) => ipcRenderer.invoke('thread:mode', threadId, mode),
  resolveApproval: (threadId, requestId, decision) =>
    ipcRenderer.invoke('thread:approval', threadId, requestId, decision),
  listSessions: (dir) => ipcRenderer.invoke('sessions:list', dir),
  sessionHistory: (dir, sessionId) => ipcRenderer.invoke('sessions:history', dir, sessionId),
  onThreadEvent: (listener) => {
    const wrapped = (_event: IpcRendererEvent, envelope: ThreadEventEnvelope): void =>
      listener(envelope)
    ipcRenderer.on('thread:event', wrapped)
    return () => ipcRenderer.removeListener('thread:event', wrapped)
  },
  linkThread: (threadId, taskId) => ipcRenderer.invoke('thread:link', threadId, taskId),
  getTaskBoard: () => ipcRenderer.invoke('tasks:get'),
  setTasksDir: (dir) => ipcRenderer.invoke('tasks:setDir', dir),
  readTaskFile: (folder, file) => ipcRenderer.invoke('tasks:read', folder, file),
  onTaskBoard: (listener) => {
    const wrapped = (_event: IpcRendererEvent, board: TaskBoard): void => listener(board)
    ipcRenderer.on('tasks:changed', wrapped)
    return () => ipcRenderer.removeListener('tasks:changed', wrapped)
  },
  onSmokeRun: (listener) => {
    ipcRenderer.once('smoke:run', (_event, run: SmokeRun) => listener(run))
  },
  smokeReport: (report) => ipcRenderer.send('smoke:report', report)
}

contextBridge.exposeInMainWorld('api', api)
