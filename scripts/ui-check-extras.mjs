// Drives the real app window through three features: a skill typed as text,
// a pasted image, and subagents with a background command.
// Makes a handful of small Claude calls.
//
//   npx electron-vite build
//   node scripts/ui-check-extras.mjs <empty work folder> <screenshot folder> [--only-subagents]

import { _electron as electron } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { flatPng } from './lib/png.mjs'

const [workDirArg, shotDirArg, flag] = process.argv.slice(2)
const onlySubagents = flag === '--only-subagents'
if (!workDirArg || !shotDirArg) {
  console.error('Usage: node scripts/ui-check-extras.mjs <empty work folder> <screenshot folder>')
  process.exit(2)
}
const workDir = resolve(workDirArg)
const shotDir = resolve(shotDirArg)
mkdirSync(shotDir, { recursive: true })

// A project skill for the first check. It only echoes a fixed line.
const skillDir = join(workDir, '.claude', 'skills', 'hello-probe')
mkdirSync(skillDir, { recursive: true })
writeFileSync(
  join(skillDir, 'SKILL.md'),
  '---\nname: hello-probe\ndescription: Probe skill. Use when the user types /hello-probe.\n---\n\n' +
    'Reply with exactly this line and nothing else: SKILL_PROBE_OK $ARGUMENTS\n'
)

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
delete env.AMORIDE_SMOKE
// The app's thread list goes to a folder of this run, not to the real one.
env.AMORIDE_USER_DATA = join(shotDir, 'app-data')
// Project settings only, so the run does not depend on the user's own rules.
env.AMORIDE_SETTING_SOURCES = 'project,local'

const results = {}
const app = await electron.launch({ args: ['.'], cwd: repoRoot, env })
const page = await app.firstWindow()
const shot = (name) => page.screenshot({ path: join(shotDir, `${name}.png`) })
const state = () => page.getByTestId('thread-state').getAttribute('data-state')
const streamText = () => page.getByTestId('messages').innerText()
const send = async (text) => {
  await page.getByTestId('composer-input').fill(text)
  await page.getByTestId('composer-input').press('Enter')
}

/**
 * Waits until the thread has worked and then stayed idle for three seconds with
 * nothing running beside it. Clicks Allow on every approval card on the way.
 */
async function settle(timeout, onTick) {
  const deadline = Date.now() + timeout
  let worked = false
  let idleSince = 0
  while (Date.now() < deadline) {
    const allow = page.getByTestId('allow').first()
    if (await allow.isVisible().catch(() => false)) {
      await allow.click()
      continue
    }
    const now = await state()
    const runningCards = await page
      .locator('[data-testid="task-card"][data-status="running"]')
      .count()
    if (onTick) await onTick({ state: now, runningCards })
    if (now !== 'idle') worked = true
    if (worked && now === 'idle' && runningCards === 0) {
      idleSince ||= Date.now()
      if (Date.now() - idleSince > 3000) return
    } else {
      idleSince = 0
    }
    await page.waitForTimeout(300)
  }
  throw new Error('The thread did not settle in time.')
}

try {
  await page.getByTestId('new-thread-open').click()
  await page.getByTestId('folder-input').fill(workDir)
  await page.getByTestId('new-thread').click()
  await page.getByTestId('composer-input').waitFor()

  // Every change of the thread's state, with the time since the first one.
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="thread-state"]')
    window.__states = []
    new MutationObserver(() => {
      window.__states.push([el.getAttribute('data-state'), Math.round(performance.now())])
    }).observe(el, { attributes: true, attributeFilter: ['data-state'] })
  })

  // 1. A skill, run by typing its name after a slash.
  if (!onlySubagents) {
    await send('/hello-probe 7')
    await settle(120_000)
    results.skillRan = (await streamText()).includes('SKILL_PROBE_OK 7')
    await shot('1-skill')

    // 2. A pasted image. The paste event is built by hand: a red square.
    const png = flatPng(96, [220, 30, 30]).toString('base64')
    await page.evaluate((base64) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
      const file = new File([bytes], 'red.png', { type: 'image/png' })
      const data = new DataTransfer()
      data.items.add(file)
      const box = document.querySelector('[data-testid="composer-input"]')
      box.focus()
      box.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
      )
    }, png)
    await page.getByTestId('attachments').locator('img').first().waitFor({ timeout: 10_000 })
    results.thumbnailBeforeSending = true
    await page
      .getByTestId('composer-input')
      .fill('What colour is this image? Answer with one word.')
    await shot('2-image-attached')
    await page.getByTestId('composer-input').press('Enter')
    await settle(120_000)
    results.imageShownInMessage = (await page.locator('.turn-images img').count()) === 1
    results.attachmentsClearedAfterSend = (await page.getByTestId('attachments').count()) === 0
    results.claudeSawRed = /\bred\b/i.test(await streamText())
    await shot('3-image-answered')
  }

  // 3. Two subagents and a background command.
  const seen = { maxRunning: 0, states: new Set(), shotTaken: false }
  await send(
    'Launch two general-purpose subagents in parallel with the Agent tool. ' +
      'The first runs `sleep 6; echo first-ok` with Bash. ' +
      'The second runs `sleep 3; echo second-ok` with Bash. ' +
      'Also run `sleep 5; echo bg-ok` with Bash in the background. ' +
      'Wait for all three, then reply with exactly: ALL DONE'
  )
  await settle(240_000, async (tick) => {
    seen.states.add(tick.state)
    seen.maxRunning = Math.max(seen.maxRunning, tick.runningCards)
    if (tick.runningCards >= 2 && !seen.shotTaken) {
      seen.shotTaken = true
      await page.waitForTimeout(1500)
      await shot('4-subagents-running')
    }
  })
  results.subagents = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('[data-testid="task-card"]')]
    return {
      cards: cards.length,
      statuses: cards.map((card) => card.getAttribute('data-status')),
      titles: cards.map((card) => card.querySelector('.task-title')?.textContent),
      nestedCards: document.querySelectorAll('.task-children [data-testid="task-card"]').length,
      sendButtonInsideConversation: (() => {
        const button = document.querySelector('[data-testid="send"]').getBoundingClientRect()
        const column = document
          .querySelector('[data-testid="thread-window"]')
          .getBoundingClientRect()
        return button.right <= column.right
      })(),
      cardsWithSteps: cards.filter((card) => card.querySelector('.task-steps')).length,
      cardsWithReport: cards.filter((card) => card.querySelector('.task-report')).length,
      subagentRowsInConversation: [...document.querySelectorAll('.tool .tool-name')].filter((el) =>
        el.textContent.startsWith('Subagent')
      ).length
    }
  })
  results.subagents.maxRunningAtOnce = seen.maxRunning
  results.subagents.statesSeen = [...seen.states]
  results.finalReplyShown = (await streamText()).includes('ALL DONE')
  // How long each state lasted, in order: shows any short "idle" between two turns.
  results.stateTimeline = await page.evaluate(() =>
    window.__states.map(([state, at], index, all) => [
      state,
      index + 1 < all.length ? all[index + 1][1] - at : null
    ])
  )
  await shot('5-subagents-done')

  results.ok =
    (onlySubagents || (results.skillRan && results.imageShownInMessage && results.claudeSawRed)) &&
    results.subagents.cards >= 3 &&
    results.subagents.statuses.every((status) => status === 'completed') &&
    results.subagents.sendButtonInsideConversation &&
    results.finalReplyShown
} catch (error) {
  results.ok = false
  results.error = String(error)
  await shot('error').catch(() => {})
} finally {
  await app.close().catch(() => {})
}

console.log('UI_CHECK_EXTRAS ' + JSON.stringify(results, null, 2))
process.exit(results.ok ? 0 : 1)
