import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { PermissionModeName, SmokeReport, SmokeRun, StartThreadOptions } from '../shared/types'
import { FakeBackend } from './backend/fake'
import { SdkBackend } from './backend/sdk'
import type { ThreadBackend, ThreadEventSink } from './backend/types'
import { checkImages } from './validate'

let mainWindow: BrowserWindow | undefined

const toWindow: ThreadEventSink = (threadId, event) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('thread:event', { threadId, event })
  }
}

/**
 * AMORIDE_BACKEND=fake replays scripted threads instead of running Claude, for
 * tests. A packaged app ignores it: what you install always runs real threads.
 */
const useFake = !app.isPackaged && process.env.AMORIDE_BACKEND === 'fake'
const threads: ThreadBackend = useFake ? new FakeBackend(toWindow) : new SdkBackend(toWindow)

/** Only the app's own window may call the main process. */
function assertTrusted(event: IpcMainInvokeEvent | IpcMainEvent): void {
  if (!mainWindow || event.sender !== mainWindow.webContents) {
    throw new Error('IPC call from an unknown sender was refused.')
  }
}

function handle<Args extends unknown[], Result>(
  channel: string,
  handler: (...args: Args) => Result | Promise<Result>
): void {
  ipcMain.handle(channel, (event, ...args) => {
    assertTrusted(event)
    return handler(...(args as Args))
  })
}

function registerIpc(): void {
  handle('app:homeDir', () => homedir())
  handle('app:pickFolder', async () => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  handle('thread:start', (options: StartThreadOptions) => threads.start(options))
  handle('thread:send', (threadId: string, text: string, images?: unknown) =>
    threads.send(threadId, text, checkImages(images))
  )
  handle('thread:stopTask', (threadId: string, taskId: string) =>
    threads.stopTask(threadId, taskId)
  )
  handle('thread:interrupt', (threadId: string) => threads.interrupt(threadId))
  handle('thread:mode', (threadId: string, mode: PermissionModeName) =>
    threads.setPermissionMode(threadId, mode)
  )
  handle('thread:approval', (threadId: string, requestId: string, allow: boolean) =>
    threads.resolveApproval(threadId, requestId, allow)
  )
  handle('sessions:list', (dir: string) => threads.listSessions(dir))
  handle('sessions:history', (dir: string, sessionId: string) => threads.history(dir, sessionId))
}

/**
 * Smoke mode (AMORIDE_SMOKE=1): the app sends one prompt through the normal UI
 * path, prints what the UI received, and quits. Used to check the whole chain
 * without clicking.
 */
function runSmoke(window: BrowserWindow): void {
  const run: SmokeRun = {
    cwd: process.env.AMORIDE_SMOKE_CWD ?? homedir(),
    prompt: process.env.AMORIDE_SMOKE_PROMPT ?? 'Reply with exactly: hello from AmorIDE'
  }
  const timeout = setTimeout(
    () => {
      console.log('SMOKE_RESULT ' + JSON.stringify({ ok: false, reason: 'timeout' }))
      app.exit(1)
    },
    Number(process.env.AMORIDE_SMOKE_TIMEOUT_MS ?? 180_000)
  )
  ipcMain.once('smoke:report', (event, report: SmokeReport) => {
    assertTrusted(event)
    clearTimeout(timeout)
    console.log('SMOKE_RESULT ' + JSON.stringify(report))
    threads.closeAll()
    app.exit(report.ok ? 0 : 1)
  })
  window.webContents.once('did-finish-load', () => {
    window.webContents.send('smoke:run', run)
  })
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1200,
    height: 800,
    show: false,
    title: 'AmorIDE',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  mainWindow = window

  window.on('ready-to-show', () => window.show())
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = undefined
  })

  // The UI never navigates away and never opens windows. Web links open in the browser.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())

  if (process.env.AMORIDE_SMOKE) runSmoke(window)

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) {
    void window.loadURL(devUrl)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

void app.whenReady().then(() => {
  registerIpc()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  threads.closeAll()
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => threads.closeAll())
