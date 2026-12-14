// Drives the real app window through a restart, on real Claude: a thread is
// closed in the middle of a turn, comes back as interrupted, and Resume opens
// it with its messages without sending anything. Makes two small Claude calls.
//
//   npx electron-vite build
//   node scripts/ui-check-restart.mjs <empty work folder> <screenshot folder>

import { _electron as electron } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const [workDirArg, shotDirArg] = process.argv.slice(2)
if (!workDirArg || !shotDirArg) {
  console.error('Usage: node scripts/ui-check-restart.mjs <empty work folder> <screenshot folder>')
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
delete env.AMORIDE_BACKEND
env.AMORIDE_SETTING_SOURCES = 'project,local'
// The app's thread list goes to a folder of this run, not to the real one.
// Both launches share it: the second one is a restart.
env.AMORIDE_USER_DATA = join(shotDir, 'app-data')

const results = {}
let app
const start = async () => {
  app = await electron.launch({ args: ['.'], cwd: repoRoot, env })
  return app.firstWindow()
}

try {
  // First run: a turn long enough to be closed in the middle of.
  let page = await start()
  await page.getByTestId('new-thread-open').click()
  await page.getByTestId('folder-input').fill(workDir)
  await page.getByTestId('new-thread').click()
  await page
    .getByTestId('composer-input')
    .fill('Remember the word PELICAN. Then count slowly from 1 to 300, one number per line.')
  await page.getByTestId('composer-input').press('Enter')
  await page.locator('[data-testid="thread-state"][data-state="running"]').waitFor()
  await page
    .getByText(/^\s*12\s*$/m)
    .first()
    .waitFor({ timeout: 120_000 })
  results.stateWhenClosed = await page.getByTestId('thread-state').getAttribute('data-state')
  await app.close()

  // Second run: the thread is back, as interrupted.
  page = await start()
  const row = page.getByTestId('thread-row').first()
  await row.waitFor({ timeout: 30_000 })
  results.threadsListed = await page.getByTestId('thread-row').count()
  results.stateAfterRestart = await row.getAttribute('data-state')
  await row.click()
  await page.getByTestId('resume').waitFor()
  results.composerHiddenBeforeResume = !(await page.getByTestId('composer').isVisible())
  await page.screenshot({ path: join(shotDir, '1-interrupted.png') })

  await page.getByTestId('resume').click()
  await page.getByText('Resumed here.').waitFor({ timeout: 60_000 })
  await page.locator('[data-testid="thread-state"][data-state="idle"]').waitFor()
  const resumed = await page.getByTestId('messages').innerText()
  results.firstPromptShown = resumed.includes('Remember the word PELICAN')
  results.partialAnswerShown = /\b12\b/.test(resumed)
  results.unfinishedTurnNoted = resumed.includes('AmorIDE was closed while this thread was working')
  // Resume sent nothing: the thread stays idle and no turn starts.
  await page.waitForTimeout(3000)
  results.stillIdleAfterResume =
    (await page.getByTestId('thread-state').getAttribute('data-state')) === 'idle'
  await page.screenshot({ path: join(shotDir, '2-resumed.png') })

  // The conversation is the same one: Claude still knows the word.
  await page
    .getByTestId('composer-input')
    .fill('Stop counting. Which word did I ask you to remember? Answer with that word only.')
  await page.getByTestId('composer-input').press('Enter')
  await page.locator('[data-testid="thread-state"][data-state="running"]').waitFor()
  await page
    .locator('[data-testid="thread-state"][data-state="idle"]')
    .waitFor({ timeout: 120_000 })
  const after = await page.getByTestId('messages').innerText()
  results.rememberedAfterResume = /PELICAN/i.test(after.slice(after.lastIndexOf('Which word')))
  await page.screenshot({ path: join(shotDir, '3-continued.png') })

  results.ok =
    results.stateWhenClosed === 'running' &&
    results.threadsListed === 1 &&
    results.stateAfterRestart === 'interrupted' &&
    results.composerHiddenBeforeResume &&
    results.firstPromptShown &&
    results.unfinishedTurnNoted &&
    results.stillIdleAfterResume &&
    results.rememberedAfterResume
} catch (error) {
  results.ok = false
  results.error = String(error)
  await (await app?.firstWindow())?.screenshot({ path: join(shotDir, 'error.png') }).catch(() => {})
} finally {
  await app?.close().catch(() => {})
}

console.log('UI_CHECK_RESTART ' + JSON.stringify(results, null, 2))
process.exit(results.ok ? 0 : 1)
