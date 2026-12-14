// Drives the real app window through the "/" menu: it lists the skills and
// commands of the folder, filters as you type, and completes the name.
// Nothing is sent, so this makes no Claude call.
//
//   npx electron-vite build
//   node scripts/ui-check-slash.mjs <empty work folder> <screenshot folder> [--my-settings]
//
// With --my-settings the thread loads your own Claude Code settings too, to see
// the menu with your real skills. Only the first screenshot is the point then.

import { _electron as electron } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const [workDirArg, shotDirArg, flag] = process.argv.slice(2)
if (!workDirArg || !shotDirArg) {
  console.error(
    'Usage: node scripts/ui-check-slash.mjs <empty work folder> <screenshot folder> [--my-settings]'
  )
  process.exit(2)
}
const workDir = resolve(workDirArg)
const shotDir = resolve(shotDirArg)
mkdirSync(shotDir, { recursive: true })

// A project skill that only this folder has, so the check knows one name for sure.
const skillDir = join(workDir, '.claude', 'skills', 'hello-probe')
mkdirSync(skillDir, { recursive: true })
writeFileSync(
  join(skillDir, 'SKILL.md'),
  '---\nname: hello-probe\ndescription: Probe skill. Use when the user types /hello-probe.\n' +
    'argument-hint: <number>\n---\n\n' +
    'Reply with exactly this line and nothing else: SKILL_PROBE_OK $ARGUMENTS\n'
)

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
delete env.AMORIDE_SMOKE
// The app's thread list goes to a folder of this run, not to the real one.
env.AMORIDE_USER_DATA = join(shotDir, 'app-data')
if (flag !== '--my-settings') env.AMORIDE_SETTING_SOURCES = 'project,local'

const results = {}
const app = await electron.launch({ args: ['.'], cwd: repoRoot, env })
const page = await app.firstWindow()
const shot = (name) => page.screenshot({ path: join(shotDir, `${name}.png`) })
const input = page.getByTestId('composer-input')
const menu = page.getByTestId('slash-menu')
const options = page.getByTestId('slash-option')
const highlighted = () => page.locator('[data-testid="slash-option"][aria-selected="true"]')
const nameOf = async (locator) => (await locator.locator('.slash-name').innerText()).trim()

try {
  await page.getByTestId('new-thread-open').click()
  await page.getByTestId('folder-input').fill(workDir)
  await page.getByTestId('new-thread').click()
  await input.waitFor()

  // 1. A slash alone lists everything, before any message was sent.
  await input.pressSequentially('/')
  await options.first().waitFor({ timeout: 30_000 })
  results.listedOnSlash = await options.count()
  results.listsTheProjectSkill = (await menu.innerText()).includes('/hello-probe')
  results.menuInsideWindow = await page.evaluate(() => {
    const box = document.querySelector('[data-testid="slash-menu"]').getBoundingClientRect()
    const field = document.querySelector('[data-testid="composer-input"]').getBoundingClientRect()
    return box.top >= 0 && box.bottom <= field.top && box.right <= window.innerWidth
  })
  await shot('1-slash-all')

  // 2. Arrow keys move the highlight and it stays in view.
  const first = await nameOf(highlighted())
  await input.press('ArrowDown')
  await input.press('ArrowDown')
  const third = await nameOf(highlighted())
  await input.press('ArrowUp')
  await input.press('ArrowUp')
  await input.press('ArrowUp')
  results.arrowsMove = first !== third
  results.arrowUpWrapsToLast = (await nameOf(highlighted())) === (await nameOf(options.last()))
  results.highlightStaysVisible = await page.evaluate(() => {
    const box = document.querySelector('[data-testid="slash-menu"]').getBoundingClientRect()
    const row = document
      .querySelector('[data-testid="slash-option"][aria-selected="true"]')
      .getBoundingClientRect()
    return row.top >= box.top - 1 && row.bottom <= box.bottom + 1
  })
  await shot('2-wrapped-to-last')

  // 3. Typing filters. The skill of this folder comes first for "hel".
  await input.pressSequentially('hel')
  results.filteredCount = await options.count()
  results.bestMatch = await nameOf(options.first())
  results.hintShown = (await options.first().innerText()).includes('<number>')
  await shot('3-filtered')

  // 4. Esc closes the list and keeps the text. Typing opens it again.
  await input.press('Escape')
  results.escCloses = (await menu.count()) === 0 && (await input.inputValue()) === '/hel'
  await input.pressSequentially('l')
  results.typingReopens = (await menu.count()) === 1

  // 5. Enter completes the name instead of sending. The list closes.
  await input.press('Enter')
  results.enterCompletes = (await input.inputValue()) === '/hello-probe '
  results.closedAfterPick = (await menu.count()) === 0
  results.nothingSent = (await page.locator('.turn-user').count()) === 0
  await shot('4-completed')

  // 6. Tab completes too, and a click on a row does the same.
  await input.fill('')
  await input.pressSequentially('/hello')
  await input.press('Tab')
  results.tabCompletes = (await input.inputValue()) === '/hello-probe '
  await input.fill('')
  await input.pressSequentially('/hello')
  await options.first().click()
  results.clickCompletes = (await input.inputValue()) === '/hello-probe '
  results.focusKeptAfterClick = await page.evaluate(
    () => document.activeElement?.getAttribute('data-testid') === 'composer-input'
  )

  // 7. A path, or a slash later in the message, opens nothing.
  await input.fill('')
  await input.pressSequentially('/Users/')
  results.pathOpensNothing = (await menu.count()) === 0
  await input.fill('')
  await input.pressSequentially('see a/b')
  results.midMessageOpensNothing = (await menu.count()) === 0
  await input.fill('')
  await input.pressSequentially('/zzzzqq')
  results.noMatchOpensNothing = (await menu.count()) === 0

  const strict = flag !== '--my-settings'
  results.ok =
    results.listedOnSlash > 0 &&
    results.listsTheProjectSkill &&
    results.menuInsideWindow &&
    results.arrowsMove &&
    results.arrowUpWrapsToLast &&
    results.highlightStaysVisible &&
    (!strict || results.bestMatch.startsWith('/hello-probe')) &&
    (!strict || results.hintShown) &&
    results.escCloses &&
    results.typingReopens &&
    (!strict || results.enterCompletes) &&
    results.closedAfterPick &&
    results.nothingSent &&
    (!strict || (results.tabCompletes && results.clickCompletes)) &&
    results.focusKeptAfterClick &&
    results.pathOpensNothing &&
    results.midMessageOpensNothing &&
    results.noMatchOpensNothing
} catch (error) {
  results.ok = false
  results.error = String(error)
  await shot('error').catch(() => {})
} finally {
  await app.close().catch(() => {})
}

console.log('UI_CHECK_SLASH ' + JSON.stringify(results, null, 2))
process.exit(results.ok ? 0 : 1)
