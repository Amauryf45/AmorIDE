import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launch, type AppWindow } from './window'

// A real folder: terminals start in it.
const folder = realpathSync(mkdtempSync(join(tmpdir(), 'amoride-term-app-')))

let w: AppWindow
beforeAll(async () => {
  w = await launch()
})
afterAll(async () => {
  await w?.app.close()
  rmSync(folder, { recursive: true, force: true })
})

/** What the terminal in front shows, as one text: a long line wraps over several rows. */
const screen = async (): Promise<string> =>
  (
    await w.page
      .locator('[data-testid="terminal-screen"][style*="visible"] .xterm-rows')
      .innerText()
      .catch(() => '')
  ).replace(/\n/g, '')

describe('terminals (2.6)', () => {
  it('open from the top bar and run my commands', async () => {
    await w.page.getByTestId('terminal-toggle').click()
    await w.page.getByTestId('terminal-panel').waitFor()
    await expect.poll(() => w.page.getByTestId('terminal-tab').count()).toBe(1)
    await w.page.locator('[data-testid="terminal-screen"] .xterm').first().click()
    await w.page.keyboard.type('echo "sum $((40 + 2))"')
    await w.page.keyboard.press('Enter')
    await expect.poll(screen, { timeout: 5000 }).toContain('sum 42')
  })

  it('keep several, each with its own screen, and close', async () => {
    await w.page.getByTestId('terminal-new').click()
    await expect.poll(() => w.page.getByTestId('terminal-tab').count()).toBe(2)
    await expect.poll(screen).not.toContain('sum 42')
    await w.page.getByTestId('terminal-close').last().click()
    await expect.poll(() => w.page.getByTestId('terminal-tab').count()).toBe(1)
    await expect.poll(screen).toContain('sum 42')
  })
})

/** What the open thread's own terminal shows, as one text. */
const threadScreen = async (): Promise<string> =>
  (
    await w.page
      .locator(
        '[data-testid="thread-terminal"] [data-testid="terminal-screen"][style*="visible"] .xterm-rows'
      )
      .innerText()
      .catch(() => '')
  ).replace(/\n/g, '')

describe('a command from a thread (2.7, 2.8)', () => {
  it('asks for its placeholders, then is typed into the thread terminal without running', async () => {
    await w.newThread(undefined, undefined, folder)
    await w.send('scenario: command')
    await w.page.getByTestId('send-to-terminal').waitFor()
    await w.page.getByTestId('send-to-terminal').click()

    const dialog = w.page.getByTestId('placeholder-dialog')
    await dialog.waitFor()
    await dialog.locator('[data-testid="placeholder-input"][data-key="NAME"]').fill('world')
    await dialog.getByTestId('placeholder-send').click()
    await dialog.waitFor({ state: 'detached' })

    // The thread stays open, and the command lands in its own terminal, not run.
    await w.page.getByTestId('thread-terminal').waitFor()
    expect(await w.page.getByTestId('thread-window').isVisible()).toBe(true)
    await expect.poll(threadScreen, { timeout: 5000 }).toContain('echo "hello world"')
    expect((await threadScreen()).split('hello world').length).toBe(2)

    // Enter runs it, in the thread's folder.
    await w.page.keyboard.press('Enter')
    await expect.poll(async () => (await threadScreen()).split('hello world').length).toBe(3)

    // It stays apart from the workspace's terminals.
    expect(await w.page.getByTestId('terminal-tab').count()).toBe(1)
  })

  it('hides with ⌃` and keeps what it showed', async () => {
    await w.page.locator('[data-testid="thread-terminal"] .xterm').click()
    await w.page.keyboard.press('Control+Backquote')
    await w.page.getByTestId('thread-terminal').waitFor({ state: 'detached' })
    expect(await w.page.getByTestId('thread-window').isVisible()).toBe(true)
    await w.page.getByTestId('thread-terminal-toggle').click()
    await expect.poll(threadScreen).toContain('hello world')
  })

  it('keeps several tabs: a command goes to the one in front', async () => {
    await w.page.getByTestId('thread-terminal-new').click()
    await expect.poll(() => w.page.getByTestId('thread-terminal-tab').count()).toBe(2)
    await expect.poll(threadScreen).not.toContain('hello world')
    await w.page.getByTestId('send-to-terminal').click()
    const dialog = w.page.getByTestId('placeholder-dialog')
    await dialog.locator('[data-testid="placeholder-input"][data-key="NAME"]').fill('tabs')
    await dialog.getByTestId('placeholder-send').click()
    await expect.poll(threadScreen, { timeout: 5000 }).toContain('echo "hello tabs"')

    // Closing it brings the first back; the workspace panel is untouched.
    await w.page.getByTestId('thread-terminal-close').last().click()
    await expect.poll(() => w.page.getByTestId('thread-terminal-tab').count()).toBe(1)
    await expect.poll(threadScreen).toContain('hello world')
    expect(await w.page.getByTestId('terminal-tab').count()).toBe(1)
  })

  it('Esc in it stays with the shell', async () => {
    await w.page.locator('[data-testid="thread-terminal"] .xterm').click()
    await w.page.keyboard.press('Escape')
    expect(await w.page.getByTestId('thread-window').isVisible()).toBe(true)
  })
})
