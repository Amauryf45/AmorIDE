import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Notification,
  net,
  protocol,
  powerSaveBlocker,
  shell
} from 'electron'
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron'
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { PermissionModeName, SmokeReport, SmokeRun } from '../shared/types'
import { FakeBackend } from './backend/fake'
import { SdkBackend } from './backend/sdk'
import type { ThreadEventSink } from './backend/types'
import { Store } from './store'
import { TaskService } from './task-service'
import { FileService } from './files'
import { previewMapping } from './tasks/mapping'
import { loginPathReady } from './shell-path'
import { TerminalService } from './terminals'
import { ThreadService, type Attention } from './thread-service'
import {
  checkTicketUrl,
  checkDecision,
  checkFolder,
  checkImages,
  checkNewThread,
  checkColor,
  checkImport,
  checkPosition,
  checkSessionIds,
  checkTaskId,
  checkLayout,
  checkMappingChoice,
  checkSearchOptions,
  checkWorkspaceName,
  checkText,
  checkTitle,
  checkWorkspace
} from './validate'

/** Folders macOS opens as a program or a package, not as a folder. */
const BUNDLE =
  /\.(app|bundle|pkg|mpkg|framework|plugin|kext|prefpane|workflow|action|appex|xpc)\/?$/i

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

/**
 * AMORIDE_HIDE_WINDOW=1 keeps the window off the screen, for tests: they then
 * run without taking the focus, and a click on the real screen cannot close
 * the app under them. A packaged app ignores it.
 */
const hideWindow = !app.isPackaged && process.env.AMORIDE_HIDE_WINDOW === '1'
// macOS slows down an app that shows no window (App Nap): its timers can then
// fire seconds late, and a test that waits on them stalls. Not during tests.
if (hideWindow) powerSaveBlocker.start('prevent-app-suspension')

/**
 * AMORIDE_USER_DATA puts everything the app keeps in another folder, for tests.
 * Otherwise the installed app and `npm run dev` share one folder, whatever each
 * is called: the threads I use every day are the same in both.
 */
const dataDir = process.env.AMORIDE_USER_DATA
app.setPath(
  'userData',
  dataDir ??
    // The fake backend (tests, trying scenarios) never touches the real data, nor waits on the app using it.
    (useFake
      ? mkdtempSync(join(tmpdir(), 'amoride-fake-'))
      : join(app.getPath('appData'), 'amoride'))
)

// Images of the Markdown files shown in the viewer, and nothing else, load
// through this scheme: only image files inside the workspace's folders.
protocol.registerSchemesAsPrivileged([
  { scheme: 'amor-file', privileges: { standard: true, secure: true, supportFetchAPI: true } }
])
const IMAGE = new Set(['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.avif', '.bmp', '.ico'])

// One AmorIDE at a time on the same data: two would write the same store and
// resume the same Claude sessions. The one already open comes to the front.
if (!app.requestSingleInstanceLock()) {
  console.error('AmorIDE is already open on this data: quit it first.')
  process.exit(0)
}

/**
 * The thread list is kept in a file in the app's own data folder. Two cases
 * keep it in memory only, so they never touch the real list: a smoke run, and
 * the fake backend when no data folder was given.
 */
function storePath(): string {
  if (process.env.AMORIDE_SMOKE || (useFake && !dataDir)) return ':memory:'
  const folder = app.getPath('userData')
  mkdirSync(folder, { recursive: true })
  return join(folder, 'amoride.db')
}

function openStore(): Store {
  try {
    return new Store(storePath())
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    dialog.showErrorBox('AmorIDE cannot open its thread list', reason)
    app.exit(1)
    throw error
  }
}

const store = openStore()
const ATTENTION_TEXT: Record<Attention, string> = {
  'needs-you': 'Needs you',
  answered: 'Claude answered',
  stopped: 'The turn ended early'
}

/**
 * Tells me with a macOS notification that a thread needs me or answered, only
 * while AmorIDE is not the app in front: when it is, the dock already shows it.
 * Clicking the notification brings the window back on that thread. Says what
 * happened, never what was written.
 */
function notify(threadId: string, why: Attention): void {
  if (hideWindow || !Notification.isSupported()) return
  if (BrowserWindow.getFocusedWindow()) return
  const thread = store.thread(threadId)
  if (!thread) return
  const notification = new Notification({ title: thread.title, body: ATTENTION_TEXT[why] })
  notification.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
    mainWindow.webContents.send('thread:show', threadId)
  })
  notification.show()
}

const threads = new ThreadService({
  store,
  createBackend: (sink) => (useFake ? new FakeBackend(sink) : new SdkBackend(sink)),
  toWindow,
  idleHoldMs: 300,
  onAttention: notify
})

/** The workspaces in use. Grows when one is made, shrinks when one is put away. */
const workspaceIds = store.workspaces().map((workspace) => workspace.id)

/**
 * The folders whose files a workspace shows, most used first: the folders of
 * its threads, its tasks folder, and the ones I added. Only those that exist.
 */
function fileRootsOf(workspaceId: string): string[] {
  const fromThreads = store
    .threads()
    .filter((thread) => thread.workspaceId === workspaceId)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((thread) => thread.cwd)
  const tasksDir = store.tasksDir(workspaceId)
  const all = [...fromThreads, ...(tasksDir ? [tasksDir] : []), ...store.extraFolders(workspaceId)]
  return [...new Set(all)].filter((folder) => existsSync(folder))
}

/** The window may reach the files of any workspace's folders, and nothing else. */
const files = new FileService(
  () => workspaceIds.flatMap(fileRootsOf),
  (root) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('files:changed', root)
  }
)
/** Terminals: what they print goes straight to the window. */
const terminals = new TerminalService({
  data: (id, data) => {
    if (mainWindow && !mainWindow.isDestroyed())
      mainWindow.webContents.send('terminal:data', { id, data })
  },
  exit: (id, code) => {
    if (mainWindow && !mainWindow.isDestroyed())
      mainWindow.webContents.send('terminal:exit', { id, code })
  }
})

/** A size in characters, from the window: a whole number in a sane range. */
function checkCells(value: unknown, max: number): number {
  const number = Number(value)
  if (!Number.isInteger(number) || number < 1 || number > max)
    throw new Error('This size could not be read.')
  return number
}

/** Only the folder shown is watched. */
let watchedRoot: string | undefined

function newBoard(workspaceId: string): TaskService {
  return new TaskService({
    store,
    workspaceId,
    onChange: (board) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('tasks:changed', { workspaceId, board })
      }
    }
  })
}

/** One board per workspace, each watching its own tasks folder. */
const boards = new Map(workspaceIds.map((workspaceId) => [workspaceId, newBoard(workspaceId)]))

function boardOf(workspaceId: unknown): TaskService {
  return boards.get(checkWorkspace(workspaceId, workspaceIds))!
}

function shutDown(): void {
  for (const board of boards.values()) board.close()
  threads.closeAll()
  terminals.closeAll()
  files.close()
  store.close()
}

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
  handle('files:roots', (workspaceId: unknown) =>
    fileRootsOf(checkWorkspace(workspaceId, workspaceIds))
  )
  handle('files:addRoot', async (workspaceId: unknown) => {
    const workspace = checkWorkspace(workspaceId, workspaceIds)
    if (mainWindow) {
      const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] })
      const folder = result.canceled ? undefined : result.filePaths[0]
      if (folder) store.addExtraFolder(workspace, folder)
    }
    return fileRootsOf(workspace)
  })
  handle('files:list', (dir: unknown) => files.list(checkText(dir)))
  handle('files:read', (path: unknown) => files.read(checkText(path)))
  handle('files:search', (root: unknown, query: unknown, options: unknown) =>
    files.search(checkText(root), checkText(query).slice(0, 500), checkSearchOptions(options))
  )
  handle('files:all', (root: unknown) => files.allFiles(checkText(root)))
  handle('files:existing', (paths: unknown, cwd: unknown) => {
    if (!Array.isArray(paths)) throw new Error('These paths could not be read.')
    return files.existing(paths.map(checkText), checkText(cwd))
  })
  handle('files:reveal', async (path: unknown) => {
    shell.showItemInFolder(await files.allowed(checkText(path)))
  })
  handle('files:watch', async (root: unknown) => {
    const real = await files.allowed(checkText(root))
    if (watchedRoot && watchedRoot !== real) files.unwatch(watchedRoot)
    watchedRoot = real
    files.watch(real)
  })
  handle(
    'terminal:create',
    (workspaceId: unknown, cwd: unknown, cols: unknown, rows: unknown, threadId: unknown) =>
      terminals.create(
        checkWorkspace(workspaceId, workspaceIds),
        cwd === null ? undefined : (checkFolder(cwd) ?? undefined),
        checkCells(cols, 1000),
        checkCells(rows, 500),
        threadId === null || threadId === undefined ? null : checkText(threadId)
      )
  )
  handle('terminal:list', (workspaceId: unknown) =>
    terminals.list(checkWorkspace(workspaceId, workspaceIds))
  )
  handle('terminal:write', (id: unknown, data: unknown) =>
    terminals.write(checkText(id), checkText(data))
  )
  handle('terminal:resize', (id: unknown, cols: unknown, rows: unknown) =>
    terminals.resize(checkText(id), checkCells(cols, 1000), checkCells(rows, 500))
  )
  handle('terminal:type', (id: unknown, command: unknown, folder: unknown) =>
    terminals.type(
      checkText(id),
      checkText(command),
      folder === null ? undefined : (checkFolder(folder) ?? undefined)
    )
  )
  handle('terminal:close', (id: unknown) => terminals.close(checkText(id)))
  handle('workspaces:list', () => ({
    workspaces: store.workspaces(),
    activeId: store.activeWorkspace()
  }))
  handle('workspaces:setActive', (workspaceId: unknown) =>
    store.setActiveWorkspace(checkWorkspace(workspaceId, workspaceIds))
  )
  // A new workspace: a name, the folder it works in, and how its tasks are read there.
  handle('workspaces:add', async (name: unknown, folder: unknown, choice: unknown) => {
    const dir = checkFolder(folder)
    if (!dir || !existsSync(dir)) throw new Error('Choose a folder that exists.')
    const id = store.addWorkspace(checkWorkspaceName(name), dir, checkMappingChoice(choice))
    workspaceIds.push(id)
    boards.set(id, newBoard(id))
    store.setActiveWorkspace(id)
    return { workspaces: store.workspaces(), activeId: id }
  })
  handle('workspaces:rename', (workspaceId: unknown, name: unknown) => {
    store.renameWorkspace(checkWorkspace(workspaceId, workspaceIds), checkWorkspaceName(name))
    return store.workspaces()
  })
  // Put away, never deleted: its threads stay in the store.
  handle('workspaces:hide', (workspaceId: unknown) => {
    const id = checkWorkspace(workspaceId, workspaceIds)
    store.hideWorkspace(id)
    workspaceIds.splice(workspaceIds.indexOf(id), 1)
    boards.get(id)?.close()
    boards.delete(id)
    for (const terminal of terminals.ofWorkspace(id)) terminals.close(terminal)
    return { workspaces: store.workspaces(), activeId: store.activeWorkspace() }
  })
  handle('workspaces:setMapping', async (workspaceId: unknown, choice: unknown) => {
    const id = checkWorkspace(workspaceId, workspaceIds)
    store.setMapping(id, checkMappingChoice(choice))
    return { workspaces: store.workspaces(), board: await boards.get(id)!.board() }
  })
  handle('mapping:preview', async (folder: unknown, mapping: unknown) => {
    const dir = checkFolder(folder)
    if (!dir || !existsSync(dir)) throw new Error('Choose a folder that exists.')
    return previewMapping(dir, mapping)
  })
  handle('layout:get', (workspaceId: unknown) =>
    store.layout(checkWorkspace(workspaceId, workspaceIds))
  )
  handle('layout:set', (workspaceId: unknown, layout: unknown) =>
    store.setLayout(checkWorkspace(workspaceId, workspaceIds), checkLayout(layout))
  )
  handle('thread:list', () => threads.list())
  handle('thread:start', (request: unknown) =>
    threads.create(checkNewThread(request, workspaceIds))
  )
  handle('thread:open', (threadId: string, anyway?: unknown) =>
    threads.open(threadId, anyway === true)
  )
  handle('thread:earlier', (threadId: string, before: unknown) =>
    threads.earlierHistory(threadId, checkPosition(before))
  )
  handle('thread:close', (threadId: string) => {
    threads.close(threadId)
    // A removed thread's terminal goes with it.
    terminals.closeOfThread(threadId)
  })
  handle('thread:seen', (threadId: string) => threads.markSeen(threadId))
  handle('thread:send', (threadId: string, text: string, images?: unknown) =>
    threads.send(threadId, text, checkImages(images))
  )
  handle('thread:stopTask', (threadId: string, taskId: string) =>
    threads.stopTask(threadId, taskId)
  )
  handle('thread:interrupt', (threadId: string) => threads.interrupt(threadId))
  handle('thread:models', (threadId: unknown) => threads.models(checkText(threadId)))
  handle('thread:model', (threadId: unknown, model: unknown) =>
    threads.setModel(checkText(threadId), model === null ? null : checkText(model).slice(0, 200))
  )
  handle('thread:mode', (threadId: string, mode: PermissionModeName) =>
    threads.setPermissionMode(threadId, mode)
  )
  handle('thread:approval', (threadId: string, requestId: string, decision: unknown) =>
    threads.resolveApproval(threadId, requestId, checkDecision(decision))
  )
  handle('thread:rename', (threadId: string, title: unknown) =>
    threads.rename(threadId, checkTitle(title))
  )
  handle('thread:link', (threadId: string, taskId: unknown) =>
    threads.link(threadId, checkTaskId(taskId))
  )
  handle('thread:linkStep', (threadId: string, stepId: unknown) =>
    threads.linkStep(threadId, checkTaskId(stepId))
  )
  handle('workspaces:ticketUrls', () => store.ticketUrls())
  handle('workspaces:setTicketUrl', (workspaceId: unknown, pattern: unknown) => {
    store.setTicketUrl(checkWorkspace(workspaceId, workspaceIds), checkTicketUrl(pattern))
    return store.ticketUrls()
  })
  handle('tasks:colors', (workspaceId: unknown) =>
    store.taskColors(checkWorkspace(workspaceId, workspaceIds))
  )
  handle('tasks:setColor', (workspaceId: unknown, taskId: unknown, color: unknown) => {
    const workspace = checkWorkspace(workspaceId, workspaceIds)
    const task = checkTaskId(taskId)
    if (task === null) throw new Error('Say which task the colour is for.')
    store.setTaskColor(workspace, task, checkColor(color))
    return store.taskColors(workspace)
  })
  handle('tasks:openFolder', async (workspaceId: unknown, folder: unknown) => {
    const path = checkText(folder)
    if (!boardOf(workspaceId).knows(path))
      throw new Error('This folder is not a task on the board.')
    // Opening a path runs whatever macOS ties to it: an app bundle would launch.
    // Only a plain folder is opened; anything else (a link, a bundle) is shown in Finder instead.
    const info = await lstat(path)
    if (!info.isDirectory() || info.isSymbolicLink() || BUNDLE.test(path)) {
      shell.showItemInFolder(path)
      return
    }
    const failed = await shell.openPath(path)
    if (failed) throw new Error(failed)
  })
  handle('thread:taskNote', (threadId: string, taskId: unknown) => {
    const answeredFor = checkTaskId(taskId)
    if (answeredFor === null) throw new Error('Say which task the answer is about.')
    threads.taskNoteAnswered(threadId, answeredFor)
  })
  handle('tasks:get', (workspaceId: unknown) => boardOf(workspaceId).board())
  handle('tasks:setDir', (workspaceId: unknown, dir: unknown) =>
    boardOf(workspaceId).setDir(checkFolder(dir))
  )
  handle('tasks:read', (workspaceId: unknown, folder: unknown, file: unknown) =>
    boardOf(workspaceId).readFile(checkText(folder), checkText(file))
  )
  handle('sessions:list', (dir: string) => threads.listSessions(dir))
  handle('sessions:unsorted', () => threads.unsorted())
  handle('sessions:import', (request: unknown) =>
    threads.importSession(checkImport(request, workspaceIds))
  )
  handle('sessions:hide', (sessionIds: unknown) =>
    threads.hideSessions(checkSessionIds(sessionIds))
  )
  handle('sessions:unhide', () => threads.unhideSessions())
}

/**
 * Smoke mode (AMORIDE_SMOKE=1): the app sends one prompt through the normal UI
 * path, prints what the UI received, and quits. Used to check the whole chain
 * without clicking.
 */
function runSmoke(window: BrowserWindow): void {
  const run: SmokeRun = {
    cwd: process.env.AMORIDE_SMOKE_CWD ?? homedir(),
    prompt: process.env.AMORIDE_SMOKE_PROMPT ?? 'Reply with exactly: hello from AmorIDE',
    mode: (process.env.AMORIDE_SMOKE_MODE as PermissionModeName | undefined) || undefined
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
    shutDown()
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
      // A hidden window must keep working at full speed, or tests stall.
      backgroundThrottling: !hideWindow,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  mainWindow = window

  window.on('ready-to-show', () => {
    if (!hideWindow) window.show()
  })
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
  protocol.handle('amor-file', async (request) => {
    try {
      const path = new URL(request.url).searchParams.get('path') ?? ''
      if (!IMAGE.has(extname(path).toLowerCase())) return new Response(null, { status: 403 })
      const file = await net.fetch(pathToFileURL(await files.allowed(path)).toString())
      // An image only: an SVG runs no script, even opened on its own.
      const headers = new Headers(file.headers)
      headers.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'")
      headers.set('X-Content-Type-Options', 'nosniff')
      return new Response(file.body, { status: file.status, headers })
    } catch {
      return new Response(null, { status: 404 })
    }
  })
  // In development the Dock would show Electron's own icon: show AmorIDE's.
  if (!app.isPackaged && process.platform === 'darwin' && !hideWindow)
    app.dock?.setIcon(join(app.getAppPath(), 'resources', 'icon.png'))
  // Asked now, so the first thread does not wait for it.
  void loginPathReady()
  registerIpc()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// One window, and the conversation on screen lives in it: closing it quits the app,
// on macOS too. The thread list is kept and comes back at the next start.
app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
})

app.on('window-all-closed', () => app.quit())

let shutDownDone = false
app.on('before-quit', () => {
  if (shutDownDone) return
  shutDownDone = true
  shutDown()
})
