import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { launch, type AppWindow } from './window'

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'tasks')

// One folder for what the app keeps, shared by both launches: the second is a restart.
const userData = mkdtempSync(join(tmpdir(), 'amoride-workspaces-'))
let w: AppWindow | undefined
afterAll(async () => {
  await w?.app.close()
  rmSync(userData, { recursive: true, force: true })
})

const tab = (win: AppWindow, id: string): ReturnType<AppWindow['page']['locator']> =>
  win.page.locator(`[data-testid="workspace"][data-workspace="${id}"]`)
const threadTitles = (win: AppWindow): Promise<string[]> =>
  win.page.getByTestId('thread-row').locator('.thread-title').allInnerTexts()

/** Starts a thread in the workspace in front and gives it one exchange, so it can be told apart. */
async function threadSaying(win: AppWindow, text: string): Promise<void> {
  await win.newThread()
  await win.send(text)
  await win.page.getByText(`You said: ${text}`).waitFor()
  await win.waitForState('idle')
}

describe('workspaces (W1)', () => {
  it('are two, Work in front at first', async () => {
    w = await launch(userData)
    await tab(w, 'main').waitFor()
    expect(await w.page.getByTestId('workspace').allInnerTexts()).toEqual(['Work', 'Personal'])
    expect(await tab(w, 'main').getAttribute('aria-selected')).toBe('true')
    expect(await tab(w, 'personal').getAttribute('aria-selected')).toBe('false')
  })

  it('each show only their own threads, and a new thread stays where it was created', async () => {
    const win = w!
    await threadSaying(win, 'for work')
    expect(await threadTitles(win)).toHaveLength(1)

    await tab(win, 'personal').click()
    expect(await threadTitles(win)).toEqual([])
    // Nothing of the work thread shows: the board of this workspace is in front.
    await win.page.getByTestId('board').waitFor()
    expect(await win.page.getByText('You said: for work').count()).toBe(0)

    await threadSaying(win, 'for me')
    expect(await threadTitles(win)).toHaveLength(1)

    await tab(win, 'main').click()
    expect(await threadTitles(win)).toHaveLength(1)
    // Back in Work, the thread that was in front there is in front again.
    await win.page.getByText('You said: for work').waitFor()
    expect(await win.page.getByText('You said: for me').count()).toBe(0)
  })

  it('switch in under 300 ms', async () => {
    const win = w!
    const took = await win.page.evaluate(async () => {
      const personal = document.querySelector<HTMLElement>('[data-workspace="personal"]')!
      const started = performance.now()
      personal.click()
      // Until the conversation of the other workspace is what is on screen.
      while (!document.querySelector('[data-testid="messages"]')?.textContent?.includes('for me')) {
        await new Promise((resolve) => requestAnimationFrame(resolve))
        if (performance.now() - started > 3000) break
      }
      return performance.now() - started
    })
    expect(took).toBeLessThan(300)
    await tab(win, 'main').click()
  })

  it('each have their own tasks folder', async () => {
    const win = w!
    await win.page.getByTestId('show-board').click()
    await win.page.getByTestId('tasks-folder-input').fill(fixtures)
    await win.page.getByTestId('tasks-folder-use').click()
    await win.page.getByTestId('task-row').first().waitFor()
    expect(await win.page.getByTestId('task-row').count()).toBe(5)

    await tab(win, 'personal').click()
    await win.page.getByTestId('show-board').click()
    expect(await win.page.getByTestId('task-row').count()).toBe(0)
    expect(await win.page.getByTestId('board').innerText()).toContain(
      'Choose the folder your tasks are in'
    )
    // A thread of this workspace is offered no task of the other one.
    await win.page.getByTestId('thread-row').first().click()
    expect(await win.page.getByTestId('task-link').count()).toBe(0)

    await tab(win, 'main').click()
    await win.page.getByTestId('thread-row').first().click()
    expect(await win.page.getByTestId('task-link').locator('option').count()).toBeGreaterThan(1)
  })

  it('show, on the one that is not in front, how many of its threads need me (W3)', async () => {
    const win = w!
    await win.send('scenario: approval')
    await win.waitForState('waiting')
    // Not on the workspace in front: its threads are in view already.
    expect(await tab(win, 'main').getByTestId('workspace-waiting').count()).toBe(0)

    await tab(win, 'personal').click()
    const waiting = tab(win, 'main').getByTestId('workspace-waiting')
    await waiting.waitFor()
    expect(await waiting.innerText()).toBe('1')

    await tab(win, 'main').click()
    await win.page.getByTestId('allow').click()
    await win.waitForState('idle')
    await tab(win, 'personal').click()
    await expect.poll(() => tab(win, 'main').getByTestId('workspace-waiting').count()).toBe(0)
  })

  it('come back after a restart: the one in front, each with its threads and its folder', async () => {
    await w!.app.close()
    w = await launch(userData)
    const win = w
    await tab(win, 'personal').waitFor()
    await expect.poll(() => tab(win, 'personal').getAttribute('aria-selected')).toBe('true')
    await expect.poll(() => threadTitles(win)).toHaveLength(1)
    await win.page.getByTestId('thread-row').first().click()
    await win.page.getByText('Resumed here.').waitFor()

    await tab(win, 'main').click()
    await expect.poll(() => threadTitles(win)).toHaveLength(1)
    await win.page.getByTestId('task-row').first().waitFor()
    expect(await win.page.getByTestId('task-row').count()).toBe(5)
  })
})
