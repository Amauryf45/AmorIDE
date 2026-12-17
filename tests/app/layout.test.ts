import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { launch, type AppWindow } from './window'

// What the app keeps, shared by both launches: the second is a restart.
const userData = mkdtempSync(join(tmpdir(), 'amoride-layout-'))
const folder = realpathSync(mkdtempSync(join(tmpdir(), 'amoride-layout-files-')))
mkdirSync(join(folder, 'deeper'))
writeFileSync(join(folder, 'notes.md'), '# Notes kept open\n')
let w: AppWindow | undefined

afterAll(async () => {
  await w?.app.close()
  rmSync(userData, { recursive: true, force: true })
  rmSync(folder, { recursive: true, force: true })
})

async function restart(): Promise<AppWindow> {
  await w?.app.close()
  w = await launch(userData)
  return w
}

const entry = (win: AppWindow, name: string): ReturnType<AppWindow['page']['locator']> =>
  win.page.locator(`[data-testid="file-entry"][data-path$="/${name}"]`)

describe('each workspace comes back as it was (3.1, W2)', () => {
  it('with its open files and the folders of its terminals', async () => {
    let win = await restart()
    await win.newThread(undefined, undefined, folder)
    await win.page.getByTestId('close-window').click()

    // A file open in the files view.
    await win.page.getByTestId('view-files').click()
    await entry(win, 'notes.md').click()
    await win.page.getByTestId('file-tab').first().waitFor()

    // A terminal that moved to another folder.
    await win.page.getByTestId('terminal-toggle').click()
    await win.page.locator('[data-testid="terminal-screen"] .xterm').first().click()
    await win.page.keyboard.type(`cd '${join(folder, 'deeper')}'`)
    await win.page.keyboard.press('Enter')
    // Its tab learns where it is, and the layout is saved a moment later.
    await expect
      .poll(() => win.page.getByTestId('terminal-cwd').first().innerText(), { timeout: 8000 })
      .toBe('deeper')
    await new Promise((resolve) => setTimeout(resolve, 800))

    win = await restart()
    await expect
      .poll(() => win.page.getByTestId('terminal-cwd').first().innerText(), { timeout: 8000 })
      .toBe('deeper')
    await win.page.getByTestId('view-files').click()
    await expect
      .poll(() => win.page.getByTestId('file-tab').allInnerTexts())
      .toEqual([expect.stringContaining('notes.md')])
    await win.page.getByTestId('md-rendered').locator('h1').waitFor()
  })
})
