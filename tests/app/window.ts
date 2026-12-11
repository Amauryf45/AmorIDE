import { _electron as electron } from 'playwright-core'
import type { ElectronApplication, Locator, Page } from 'playwright-core'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** The app window, running on the fake thread backend. */
export interface AppWindow {
  app: ElectronApplication
  page: Page
  input: Locator
  /**
   * Starts a thread in a made-up folder and waits for its message box. When the
   * workspace has tasks the app asks for one: `task` is its id, or left out for no task.
   */
  newThread(task?: string): Promise<void>
  /** Types a message and presses Enter. */
  send(text: string): Promise<void>
  state(): Promise<string | null>
  waitForState(state: string): Promise<void>
  messages(): Promise<string>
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
  delete env.AMORIDE_USER_DATA
  if (userData) env.AMORIDE_USER_DATA = userData

  const app = await electron.launch({ args: ['.'], cwd: repoRoot, env })
  const page = await app.firstWindow()
  // A step that cannot be done fails soon, instead of waiting for ever.
  page.setDefaultTimeout(10_000)
  const input = page.getByTestId('composer-input')
  const threadState = page.getByTestId('thread-state')

  return {
    app,
    page,
    input,
    newThread: async (task) => {
      // The fake backend never touches the disk, so the folder need not exist.
      await page.getByTestId('folder-input').fill('/work/demo')
      const choice = page.getByTestId('new-thread-task')
      if ((await choice.count()) > 0) await choice.selectOption(task ?? '')
      const rows = await page.getByTestId('thread-row').count()
      await page.getByTestId('new-thread').click()
      // Wait for the new thread itself. The message box of the thread that was in
      // front before is already on screen, and would take what the test types next.
      await page.waitForFunction(
        (before) => document.querySelectorAll('[data-testid="thread-row"]').length > before,
        rows
      )
      await page.getByText('Write the first message below.').waitFor()
      await input.waitFor()
      await input.fill('')
    },
    send: async (text) => {
      await input.fill(text)
      await input.press('Enter')
    },
    state: () => threadState.getAttribute('data-state'),
    waitForState: async (state) => {
      await page.locator(`[data-testid="thread-state"][data-state="${state}"]`).waitFor()
    },
    messages: () => page.getByTestId('messages').innerText()
  }
}
