import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { launch, type AppWindow } from './window'

// One folder for what the app keeps, shared by every launch of this file:
// each launch after the first is a restart of the same app.
const userData = mkdtempSync(join(tmpdir(), 'amoride-restart-'))
let w: AppWindow | undefined

afterAll(async () => {
  await w?.app.close()
  rmSync(userData, { recursive: true, force: true })
})

async function restart(): Promise<AppWindow> {
  await w?.app.close()
  w = await launch(userData)
  return w
}

const rows = (win: AppWindow): ReturnType<AppWindow['page']['getByTestId']> =>
  win.page.getByTestId('thread-row')

describe('the thread list across restarts (T6)', () => {
  it('brings back an idle thread, and opens it with its messages when selected', async () => {
    let win = await restart()
    await win.newThread()
    await win.send('hello')
    await win.page.getByText('You said: hello').waitFor()
    await win.waitForState('idle')

    win = await restart()
    await rows(win).first().waitFor()
    expect(await rows(win).count()).toBe(1)
    expect(await rows(win).first().getAttribute('data-state')).toBe('idle')

    await rows(win).first().click()
    await win.page.getByText('Resumed here.').waitFor()
    expect(await win.messages()).toContain('Earlier messages of fake-session-')
    expect(await win.page.getByTestId('resume').count()).toBe(0)

    await win.send('again')
    await win.page.getByText('You said: again').waitFor()
  })

  it('shows a thread that was working as interrupted, with a Resume button that sends nothing', async () => {
    let win = await restart()
    await win.newThread()
    await win.send('scenario: long')
    await win.page.getByText('Line 5 of a long answer.').waitFor()

    // The app is closed in the middle of the turn.
    win = await restart()
    await rows(win).nth(1).waitFor()
    // The one used last comes first in the dock.
    expect(await rows(win).first().getAttribute('data-state')).toBe('interrupted')

    await rows(win).first().click()
    await win.page.getByTestId('resume').waitFor()
    expect(await win.state()).toBe('interrupted')
    // Nothing can be typed into a thread that is not open yet.
    expect(await win.page.getByTestId('composer').isVisible()).toBe(false)

    await win.page.getByTestId('resume').click()
    await win.page.getByText('Resumed here.').waitFor()
    await win.waitForState('idle')
    expect(await win.messages()).toContain('AmorIDE was closed while this thread was working.')
    expect(await win.page.getByTestId('resume').count()).toBe(0)
    // Resume sent nothing: no reply came.
    expect(await win.messages()).not.toContain('You said:')

    await win.send('carry on')
    await win.page.getByText('You said: carry on').waitFor()
    await win.waitForState('idle')
  })

  it('forgets a thread that was closed', async () => {
    let win = await restart()
    await rows(win).nth(1).waitFor()
    expect(await rows(win).count()).toBe(2)
    // The second one was resumed before the last restart: it is no longer interrupted.
    expect(
      await rows(win).evaluateAll((all) => all.map((row) => row.getAttribute('data-state')))
    ).toEqual(['idle', 'idle'])

    await rows(win).first().click()
    await win.page.getByText('Resumed here.').waitFor()
    await win.page.getByTestId('thread-menu').click()
    await win.page.getByTestId('close-thread').click()
    await expect.poll(() => rows(win).count()).toBe(1)

    win = await restart()
    await rows(win).first().waitFor()
    expect(await rows(win).count()).toBe(1)
  })
})

describe('my answer about telling Claude the task, across a restart', () => {
  it('is kept: a thread I answered for is not asked again', async () => {
    const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'tasks')
    const tasksDir = join(userData, 'tasks')
    cpSync(fixtures, tasksDir, { recursive: true })

    let win = await restart()
    await win.page.getByTestId('tasks-folder-input').fill(tasksDir)
    await win.page.getByTestId('tasks-folder-use').click()
    await win.page.getByTestId('task-column').first().waitFor()
    await win.newThread('DEMO-101')
    await win.send('hello task')
    await win.page.getByTestId('task-note-no').click()
    await win.page.getByText('You said: hello task').waitFor()
    await win.waitForState('idle')

    win = await restart()
    const row = rows(win).filter({ hasText: 'Add a dark mode to the demo app' })
    await row.click()
    await win.page.getByText('Resumed here.').waitFor()
    await win.send('once more')
    await win.page.getByText('You said: once more').waitFor()
    expect(await win.page.getByTestId('task-note-question').count()).toBe(0)
  })
})

describe('an answer I have not read, across a restart (2.12)', () => {
  it('is still marked after the restart, until I open the thread', async () => {
    let win = await restart()
    // The subagents report after the turn: that answer comes with the window closed.
    await win.newThread()
    await win.send('scenario: subagents')
    await win.waitForState('background')
    await win.page.keyboard.press('Escape')
    await win.page.getByTestId('thread-window').waitFor({ state: 'detached' })
    const unread = (): ReturnType<AppWindow['page']['locator']> =>
      win.page.locator('[data-testid="thread-row"][data-unread="true"]')
    await unread().waitFor({ timeout: 5000 })

    win = await restart()
    await unread().waitFor()
    expect(await unread().count()).toBe(1)
    await unread().click()
    await win.page.getByText('Resumed here.').waitFor()
    await win.closeWindow()

    win = await restart()
    await rows(win).first().waitFor()
    expect(await unread().count()).toBe(0)
  })
})
