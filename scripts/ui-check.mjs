// Drives the real app window: starts a thread, checks the approval card, the
// layout on a long thread, and Stop. Makes three small Claude calls.
//
//   npx electron-vite build
//   node scripts/ui-check.mjs <empty work folder> <screenshot folder>

import { _electron as electron } from 'playwright-core'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const [workDirArg, shotDirArg] = process.argv.slice(2)
if (!workDirArg || !shotDirArg) {
  console.error('Usage: node scripts/ui-check.mjs <empty work folder> <screenshot folder>')
  process.exit(2)
}
const workDir = resolve(workDirArg)
const shotDir = resolve(shotDirArg)
mkdirSync(workDir, { recursive: true })
mkdirSync(shotDir, { recursive: true })

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
delete env.AMORIDE_SMOKE
// The app's thread list goes to a folder of this run, not to the real one.
env.AMORIDE_USER_DATA = join(shotDir, 'app-data')
// Leave out the user's own settings: their allow rules would approve the Write
// below before the approval card is ever asked.
env.AMORIDE_SETTING_SOURCES = 'project,local'

const results = {}
const app = await electron.launch({ args: ['.'], cwd: repoRoot, env })
const page = await app.firstWindow()
const shot = (name) => page.screenshot({ path: join(shotDir, `${name}.png`) })
const state = () => page.getByTestId('thread-state').getAttribute('data-state')
const waitForState = (wanted, timeout) =>
  page.waitForFunction(
    (w) => document.querySelector('[data-testid="thread-state"]')?.getAttribute('data-state') === w,
    wanted,
    { timeout }
  )
const send = async (text) => {
  await page.getByTestId('composer-input').fill(text)
  await page.getByTestId('composer-input').press('Enter')
}

try {
  await page.getByTestId('new-thread-open').click()
  await page.getByTestId('folder-input').fill(workDir)
  await page.getByTestId('new-thread').click()
  await page.getByTestId('composer-input').waitFor()
  await shot('0-new-thread')

  // 1. Approval card, in "ask before acting" mode.
  await page.getByTestId('mode-select').selectOption('default')
  await send('Create a file named hello.txt that contains the word hi. Use the Write tool.')
  await page.getByTestId('approval').waitFor({ timeout: 120_000 })
  results.approvalShown = true
  results.stateWhileWaiting = await state()
  await shot('1-approval')
  await page.getByTestId('allow').click()
  await waitForState('idle', 120_000)
  results.fileCreatedAfterAllow = existsSync(join(workDir, 'hello.txt'))
  await shot('2-after-allow')

  // 2. Layout on a long thread: the header and the composer must stay on screen.
  await send(
    'Write a Markdown note about tea: a title, three sections of two paragraphs each, ' +
      'a table with four rows, a bullet list, and a short code block. About 400 words. No tools.'
  )
  await waitForState('running', 30_000)
  await waitForState('idle', 180_000)
  results.layout = await page.evaluate(() => {
    const box = (id) => document.querySelector(`[data-testid="${id}"]`).getBoundingClientRect()
    const header = box('header')
    const composer = box('composer')
    const stream = document.querySelector('[data-testid="messages"]')
    return {
      windowHeight: window.innerHeight,
      pageScrolls: document.scrollingElement.scrollHeight > window.innerHeight,
      headerOnScreen: header.top >= 0 && header.bottom <= window.innerHeight,
      composerOnScreen: composer.top >= 0 && composer.bottom <= window.innerHeight,
      streamScrolls: stream.scrollHeight > stream.clientHeight
    }
  })
  await shot('3-long-thread')

  // 3. Stop.
  await send('Count from 1 to 600, one number per line, nothing else. No tools.')
  await page.getByTestId('stop').waitFor({ timeout: 30_000 })
  await page.waitForTimeout(4000)
  const before = Date.now()
  await page.getByTestId('stop').click()
  await waitForState('idle', 30_000)
  results.stopMs = Date.now() - before
  await shot('4-stopped')

  // 4. Resume: close the thread, then bring its session back from the list of
  // past sessions. Its past messages must show. No message is sent, so the
  // session file is not written to. The session changed a moment ago, but
  // through this app: it must open without the "changed outside" warning.
  await page.getByTestId('thread-menu').click()
  await page.getByTestId('close-thread').click()
  await page.getByTestId('thread-row').first().waitFor({ state: 'detached' })
  await page.getByTestId('new-thread-open').click()
  await page.getByTestId('past-sessions').click()
  await page.getByTestId('show-sessions').click()
  await page.getByTestId('session-row').first().waitFor({ timeout: 15_000 })
  results.sessionsListed = await page.getByTestId('session-row').count()
  await page.getByTestId('session-row').first().click()
  await page.getByTestId('messages').getByText('Resumed here.').waitFor({ timeout: 15_000 })
  results.heldBack = (await page.getByTestId('changed-outside').count()) > 0
  results.resume = await page.evaluate(() => {
    const stream = document.querySelector('[data-testid="messages"]')
    return {
      userTurnsShown: stream.querySelectorAll('.turn-user').length,
      repliesShown: stream.querySelectorAll('.prose').length,
      toolRowsShown: stream.querySelectorAll('.tool').length,
      firstPromptShown: stream.textContent.includes('Create a file named hello.txt')
    }
  })
  await shot('5-resumed')

  results.ok =
    results.resume.firstPromptShown &&
    results.resume.userTurnsShown === 3 &&
    !results.heldBack &&
    results.layout.headerOnScreen &&
    results.layout.composerOnScreen &&
    !results.layout.pageScrolls &&
    results.fileCreatedAfterAllow
} catch (error) {
  results.ok = false
  results.error = String(error)
  await shot('error').catch(() => {})
} finally {
  await app.close().catch(() => {})
}

console.log('UI_CHECK ' + JSON.stringify(results, null, 2))
process.exit(results.ok ? 0 : 1)
