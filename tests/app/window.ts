import { _electron as electron } from 'playwright-core'
import type { ElectronApplication, Locator, Page } from 'playwright-core'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** The app window, running on the fake thread backend. */
export interface AppWindow {
  app: ElectronApplication
  page: Page
  /** The message box of the thread whose window is open. */
  input: Locator
  /**
   * Starts a thread in a made-up folder, from the new-thread form (⌘N), and
   * waits for its window. When the workspace has tasks the form asks for one:
   * `task` is its id, or left out for no task. `step` is a step of that task.
   */
  /** A new thread, on a task and step when given, in `/work/demo` unless another folder is given. */
  newThread(task?: string, step?: string, folder?: string): Promise<void>
  /** Types a message and presses Enter. */
  send(text: string): Promise<void>
  state(): Promise<string | null>
  waitForState(state: string): Promise<void>
  messages(): Promise<string>
  /** Closes the thread window, back to what is behind it. */
  closeWindow(): Promise<void>
  /** Brings a thread up from the dock, by a text in its row. Closes an open window first. */
  openThread(text: string): Promise<void>
}

/**
 * Starts the app. With `userData`, what the app keeps between runs goes to that
 * folder, so a second launch on it is a restart. Without it, nothing is kept.
 */
export async function launch(userData?: string): Promise<AppWindow> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value
  }
  // Shells started by VS Code set this, and Electron then runs as plain Node.
  delete env.ELECTRON_RUN_AS_NODE
  delete env.AMORIDE_SMOKE
  env.AMORIDE_BACKEND = 'fake'
  // Off the screen: the tests do not take the focus, and nothing on screen can disturb them.
  env.AMORIDE_HIDE_WINDOW = '1'
  // Terminals run a plain zsh, without my own setup, so they answer the same everywhere.
  env.AMORIDE_SHELL = '/bin/zsh -f'
  delete env.AMORIDE_USER_DATA
  if (userData) env.AMORIDE_USER_DATA = userData

  const app = await electron.launch({ args: ['.'], cwd: repoRoot, env })
  const page = await app.firstWindow()
  // A step that cannot be done fails soon, instead of waiting for ever.
  page.setDefaultTimeout(10_000)
  // Ready once the dock is drawn: the shortcuts listen from then on.
  await page.getByTestId('new-thread-open').waitFor()
  const input = page.getByTestId('thread-window').getByTestId('composer-input')
  const threadState = page.getByTestId('thread-window').getByTestId('thread-state')
  const windowOpen = (): Promise<boolean> => page.getByTestId('thread-window').isVisible()

  const closeWindow = async (): Promise<void> => {
    if (!(await windowOpen())) return
    await page.getByTestId('close-window').click()
    await page.getByTestId('thread-window').waitFor({ state: 'detached' })
  }

  return {
    app,
    page,
    input,
    newThread: async (task, step, folder) => {
      const before = (await windowOpen())
        ? await page.getByTestId('thread-window').getAttribute('data-thread-id')
        : null
      await page.keyboard.press('Meta+n')
      await page.getByTestId('new-thread-dialog').waitFor()
      // The fake backend never touches the disk, so the folder need not exist.
      await page.getByTestId('folder-input').fill(folder ?? '/work/demo')
      const choice = page.getByTestId('new-thread-task')
      const start = page.getByTestId('new-thread')
      if ((await choice.count()) > 0) await choice.selectOption(task ?? '')
      if (step) await page.getByTestId('new-thread-step').selectOption(step)
      // The tasks can arrive after the form opened, under load: the choice is then asked for again.
      if (!(await start.isEnabled()) && (await choice.count()) > 0)
        await choice.selectOption(task ?? '')
      await start.click()
      await page.getByTestId('new-thread-dialog').waitFor({ state: 'detached' })
      // Wait for the new thread itself, not the window of the one open before.
      await page.waitForFunction((previous) => {
        const id = document
          .querySelector('[data-testid="thread-window"]')
          ?.getAttribute('data-thread-id')
        return id !== undefined && id !== null && id !== previous
      }, before)
      await page.getByTestId('thread-window').getByText('Write the first message below.').waitFor()
      await input.waitFor()
      await input.fill('')
    },
    send: async (text) => {
      await input.fill(text)
      await input.press('Enter')
    },
    state: () => threadState.getAttribute('data-state'),
    waitForState: async (state) => {
      await page
        .getByTestId('thread-window')
        .locator(`[data-testid="thread-state"][data-state="${state}"]`)
        .waitFor()
    },
    messages: () => page.getByTestId('messages').innerText(),
    closeWindow,
    openThread: async (text) => {
      await closeWindow()
      await page.getByTestId('thread-row').filter({ hasText: text }).first().click()
      await page.getByTestId('thread-window').waitFor()
    }
  }
}
