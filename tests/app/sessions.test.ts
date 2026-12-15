import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launch, type AppWindow } from './window'

// The fake backend lists four sessions "made elsewhere" that can be continued:
// three in /work/demo (one changed two minutes ago, one very long) and one in
// /home/me/notes. A fifth says no folder and is never listed.
const userData = mkdtempSync(join(tmpdir(), 'amoride-sessions-'))
let w: AppWindow
beforeAll(async () => {
  w = await launch(userData)
})
afterAll(async () => {
  await w?.app.close()
  rmSync(userData, { recursive: true, force: true })
})

type Rows = ReturnType<AppWindow['page']['getByTestId']>
const sessions = (): Rows => w.page.getByTestId('unsorted-session')
const groups = (): Rows => w.page.getByTestId('session-group')
const threads = (): Rows => w.page.getByTestId('thread-row')
const workspace = (id: string): ReturnType<AppWindow['page']['locator']> =>
  w.page.locator(`[data-testid="workspace"][data-workspace="${id}"]`)

describe('sessions made in VS Code or a terminal', () => {
  it('are counted on the left, and listed by folder with the most recent first', async () => {
    const count = w.page.getByTestId('unsorted-count')
    await count.waitFor()
    expect(await count.innerText()).toBe('4')

    await w.page.getByTestId('show-unsorted').click()
    await groups().first().waitFor()
    expect(await groups().locator('h2').allInnerTexts()).toEqual(['/work/demo', '/home/me/notes'])
    expect(await groups().first().locator('.thread-title').allInnerTexts()).toEqual([
      'Still open in the editor',
      'Fix the login page',
      'A very long refactoring'
    ])
    // A session that does not say where it worked cannot be continued: it is not offered.
    expect(await w.page.getByText('A session with no folder').count()).toBe(0)
  })

  it('can be hidden one at a time or a whole folder, and brought back', async () => {
    await sessions().filter({ hasText: 'Plan the trip' }).getByTestId('session-hide').click()
    await expect.poll(() => sessions().count()).toBe(3)
    expect(await w.page.getByTestId('sessions-hidden').innerText()).toContain('1 hidden.')
    expect(await w.page.getByTestId('unsorted-count').innerText()).toBe('3')

    const hideAll = groups().first().getByTestId('group-hide')
    expect(await hideAll.innerText()).toBe('Hide all 3')
    await hideAll.click()
    await w.page.getByTestId('sessions-empty').waitFor()
    expect(await w.page.getByTestId('sessions-hidden').innerText()).toContain('4 hidden.')
    expect(await w.page.getByTestId('unsorted-count').count()).toBe(0)

    await w.page.getByTestId('sessions-unhide').click()
    await expect.poll(() => sessions().count()).toBe(4)
    expect(await w.page.getByTestId('sessions-hidden').count()).toBe(0)
  })

  it('become a thread of the workspace I choose, without being opened, and leave the list', async () => {
    const login = sessions().filter({ hasText: 'Fix the login page' })
    // The workspace in front comes first.
    expect(await login.getByTestId('session-add').allInnerTexts()).toEqual([
      'Add to Work',
      'Add to Personal'
    ])
    await login.getByTestId('session-add').first().click()
    await expect.poll(() => sessions().count()).toBe(3)
    expect(await w.page.getByTestId('unsorted-count').innerText()).toBe('3')
    const row = threads().filter({ hasText: 'Fix the login page' })
    expect(await row.count()).toBe(1)
    expect(await row.getAttribute('data-state')).toBe('idle')
    // Still on the list of sessions: adding one does not open it.
    expect(await w.page.getByTestId('sessions').count()).toBe(1)

    // Another one goes to the other workspace, and shows there only.
    await sessions()
      .filter({ hasText: 'Plan the trip' })
      .locator('[data-testid="session-add"][data-workspace="personal"]')
      .click()
    await expect.poll(() => sessions().count()).toBe(2)
    expect(await threads().filter({ hasText: 'Plan the trip' }).count()).toBe(0)
    await workspace('personal').click()
    expect(await threads().filter({ hasText: 'Plan the trip' }).count()).toBe(1)
    await workspace('main').click()
  })

  it('open with their past messages when selected, and continue the same conversation (T3)', async () => {
    await threads().filter({ hasText: 'Fix the login page' }).click()
    await w.page.getByText('Resumed here.').waitFor()
    expect(await w.messages()).toContain('Earlier messages of fake-outside-login.')
    await w.send('carry on')
    await w.page.getByText('You said: carry on').waitFor()
    await w.waitForState('idle')
  })

  it('show a long conversation from its end, and the rest a page at a time up to the first message (T3)', async () => {
    await w.closeWindow()
    await w.page.getByTestId('show-unsorted').click()
    await sessions()
      .filter({ hasText: 'A very long refactoring' })
      .getByTestId('session-add')
      .first()
      .click()
    await threads().filter({ hasText: 'A very long refactoring' }).click()
    await w.page.getByText('Resumed here.').waitFor()
    const stream = w.page.getByTestId('messages')
    const shows = (text: string): Promise<number> => stream.getByText(text, { exact: true }).count()
    expect(await shows('Old answer 700')).toBe(1)
    expect(await shows('Old question 401')).toBe(1)
    expect(await shows('Old answer 400')).toBe(0)

    const earlier = w.page.getByTestId('show-earlier')
    expect(await earlier.innerText()).toBe('Show earlier messages (400 more)')
    await earlier.click()
    await expect.poll(() => earlier.innerText()).toBe('Show earlier messages (100 more)')
    expect(await shows('Old answer 400')).toBe(1)
    // What I was reading stays in view: the messages put above did not push it away.
    const stillInView = await stream.evaluate((el) => {
      const target = [...el.querySelectorAll('.turn-user')].find(
        (node) => node.textContent === 'Old question 401'
      )
      if (!target) return false
      const box = target.getBoundingClientRect()
      const view = el.getBoundingClientRect()
      return box.bottom > view.top && box.top < view.bottom
    })
    expect(stillInView).toBe(true)

    await earlier.click()
    await expect.poll(() => earlier.count()).toBe(0)
    expect(await shows('Old question 1')).toBe(1)
    // All of it is there: 350 questions and 350 answers.
    expect(await stream.locator('.turn-user').count()).toBe(350)
  })

  it('are held back when they changed a moment ago, until I say to open them here', async () => {
    await w.closeWindow()
    await w.page.getByTestId('show-unsorted').click()
    await sessions()
      .filter({ hasText: 'Still open in the editor' })
      .getByTestId('session-add')
      .first()
      .click()
    // That was the last one to sort.
    await w.page.getByTestId('sessions-empty').waitFor()
    expect(await w.page.getByTestId('unsorted-count').count()).toBe(0)

    await threads().filter({ hasText: 'Still open in the editor' }).click()
    const notice = w.page.getByTestId('changed-outside')
    await notice.waitFor()
    expect(await notice.innerText()).toMatch(
      /^This session changed (a minute|2 minutes) ago in VS Code or a terminal, and may still be open there\./
    )
    // It is not open: nothing can be typed into it.
    expect(await w.page.getByTestId('composer').isVisible()).toBe(false)

    await w.page.getByTestId('open-anyway').click()
    await w.page.getByText('Resumed here.').waitFor()
    expect(await notice.count()).toBe(0)
    expect(await w.page.getByTestId('composer').isVisible()).toBe(true)
  })
})

describe('a past session of the folder', () => {
  it('that is a thread already shows that thread, and does not start a second one', async () => {
    // The past sessions of a folder are in the new-thread form.
    await w.closeWindow()
    await w.page.keyboard.press('Meta+n')
    await w.page.getByTestId('past-sessions').click()
    await w.page.getByTestId('show-sessions').click()
    await w.page.getByTestId('session-row').click()
    await w.page.getByText('What is in this picture?').waitFor()
    const before = await threads().count()

    await w.closeWindow()
    await w.page.keyboard.press('Meta+n')
    await w.page.getByTestId('past-sessions').click()
    await w.page.getByTestId('show-sessions').click()
    await w.page.getByTestId('session-row').click()
    await w.page.getByText('What is in this picture?').waitFor()
    expect(await threads().count()).toBe(before)
    expect(await w.page.getByTestId('rename').innerText()).toBe('An earlier conversation')
  })
})

describe('after a restart', () => {
  it('sorted sessions stay sorted, and one this app used last opens without the warning', async () => {
    await w.app.close()
    w = await launch(userData)
    await threads().first().waitFor()
    // All still there (the dock puts the one used last first).
    expect((await threads().locator('.thread-title').allInnerTexts()).sort()).toEqual([
      'A very long refactoring',
      'An earlier conversation',
      'Fix the login page',
      'Still open in the editor'
    ])
    await w.page.getByTestId('show-unsorted').click()
    await w.page.getByTestId('sessions-empty').waitFor()

    await threads().filter({ hasText: 'Still open in the editor' }).click()
    await w.page.getByText('Resumed here.').waitFor()
    expect(await w.page.getByTestId('changed-outside').count()).toBe(0)
  })
})
