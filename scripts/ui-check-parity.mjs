// Drives the real app window through a question from Claude and a plan
// proposed in plan mode, on real Claude. Makes about five small Claude calls.
//
//   npx electron-vite build
//   node scripts/ui-check-parity.mjs <empty work folder> <screenshot folder>

import { _electron as electron } from 'playwright-core'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const [workDirArg, shotDirArg] = process.argv.slice(2)
if (!workDirArg || !shotDirArg) {
  console.error('Usage: node scripts/ui-check-parity.mjs <empty work folder> <screenshot folder>')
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
// Project settings only, so the run does not depend on the user's own rules.
env.AMORIDE_SETTING_SOURCES = 'project,local'
// The app's thread list goes to a folder of this run, not to the real one.
env.AMORIDE_USER_DATA = join(shotDir, 'app-data')

const results = {}
const app = await electron.launch({ args: ['.'], cwd: repoRoot, env })
const page = await app.firstWindow()
page.setDefaultTimeout(120_000)
const shot = (name) => page.screenshot({ path: join(shotDir, `${name}.png`) })
const state = () => page.getByTestId('thread-state').getAttribute('data-state')
const streamText = () => page.getByTestId('messages').innerText()
const send = async (text) => {
  await page.getByTestId('composer-input').fill(text)
  await page.getByTestId('composer-input').press('Enter')
}
const waitIdle = () => page.locator('[data-testid="thread-state"][data-state="idle"]').waitFor()
const waitBusy = () =>
  page.locator('[data-testid="thread-state"]:not([data-state="idle"])').waitFor()

let allowClicks = 0

/** Waits for the next plan card, or for the thread to go idle. Clicks Allow on plain cards. */
async function untilPlanOrIdle() {
  const deadline = Date.now() + 240_000
  while (Date.now() < deadline) {
    if (
      await page
        .getByTestId('plan-card')
        .isVisible()
        .catch(() => false)
    )
      return 'plan'
    const allow = page.getByTestId('allow').first()
    if (await allow.isVisible().catch(() => false)) {
      await allow.click()
      allowClicks += 1
      continue
    }
    if ((await state()) === 'idle') {
      // Idle must last: a thread is idle for an instant between two turns.
      await page.waitForTimeout(1500)
      if ((await state()) === 'idle' && !(await page.getByTestId('plan-card').isVisible())) {
        return 'idle'
      }
    }
    await page.waitForTimeout(300)
  }
  throw new Error('Neither a plan nor the end of the turn came in time.')
}

try {
  await page.getByTestId('new-thread-open').click()
  await page.getByTestId('folder-input').fill(workDir)
  await page.getByTestId('new-thread').click()
  await page.getByTestId('composer-input').waitFor()

  // 1. A question: pick one of the offered options.
  await send(
    'Use the AskUserQuestion tool to ask me one question: tea or coffee. ' +
      'Two options, with the labels Tea and Coffee. ' +
      'Then reply with exactly: CHOICE=<what I answered>.'
  )
  await page.getByTestId('question-card').waitFor()
  results.stateWhileAsked = await state()
  results.optionsShown = await page
    .getByTestId('question')
    .first()
    .locator('.option-label')
    .allInnerTexts()
  await shot('1-question')
  await page.getByTestId('question').first().locator('.option-label', { hasText: 'Coffee' }).click()
  await page.getByTestId('answer-send').click()
  await waitIdle()
  results.pickedOptionCameBack = (await streamText()).includes('CHOICE=Coffee')

  // 2. The same question, answered in my own words.
  await send('Ask me the same question again, the same way, and reply the same way.')
  await page.getByTestId('question-card').waitFor()
  await page.getByTestId('question').first().getByPlaceholder('Write your own answer').fill('Mate')
  await page.getByTestId('answer-send').click()
  await waitIdle()
  results.ownWordsCameBack = (await streamText()).includes('CHOICE=Mate')
  await shot('2-question-answered')

  // 3. A question whose options carry a preview.
  await send(
    'Use the AskUserQuestion tool to ask me one question about a layout, with two options ' +
      'labelled Left and Right. Give each option a preview field: LEFT-PREVIEW for Left and ' +
      'RIGHT-PREVIEW for Right. Then reply with exactly: LAYOUT=<what I answered>.'
  )
  await page.getByTestId('question-card').waitFor()
  const preview = page.getByTestId('option-preview')
  results.previewPaneShown = (await preview.count()) === 1
  if (results.previewPaneShown) {
    results.firstPreviewShown = (await preview.innerText()).includes('LEFT-PREVIEW')
    await page
      .getByTestId('question')
      .first()
      .locator('.option-label', { hasText: 'Right' })
      .hover()
    await page.waitForTimeout(300)
    results.pointedPreviewShown = (await preview.innerText()).includes('RIGHT-PREVIEW')
    await shot('2b-question-preview')
  }
  await page.getByTestId('question').first().locator('.option-label', { hasText: 'Right' }).click()
  await page.getByTestId('answer-send').click()
  await waitIdle()
  results.previewAnswerCameBack = (await streamText()).includes('LAYOUT=Right')

  // 4. A plan: sent back once with a change, then approved to go on without asking for edits.
  await page.getByTestId('mode-select').selectOption('plan')
  await send(
    'Make a very short two-step plan to create a file named a.txt that contains the word hi. ' +
      'Present it for approval. Once it is approved, carry it out.'
  )
  await waitBusy()
  results.firstPlan = await untilPlanOrIdle()
  if (results.firstPlan === 'plan') {
    results.stateWhilePlanShown = await state()
    const first = await page.getByTestId('plan-body').innerText()
    results.firstPlanMentionsA = first.includes('a.txt')
    results.planRenderedAsList = (await page.getByTestId('plan-body').locator('li').count()) >= 2
    await shot('3-plan')
    await page.getByTestId('plan-feedback').fill('Name the file b.txt instead of a.txt.')
    await page.getByTestId('plan-reject').click()

    results.secondPlan = await untilPlanOrIdle()
    if (results.secondPlan === 'plan') {
      results.secondPlanMentionsB = (await page.getByTestId('plan-body').innerText()).includes(
        'b.txt'
      )
      results.nothingWrittenBeforeApproval =
        !existsSync(join(workDir, 'a.txt')) && !existsSync(join(workDir, 'b.txt'))
      await shot('4-plan-changed')
      results.modeOfferedFirst = await page.getByTestId('plan-mode').inputValue()
      await page.getByTestId('plan-mode').selectOption('acceptEdits')
      allowClicks = 0
      await page.getByTestId('plan-approve').click()
      results.afterApproval = await untilPlanOrIdle()
      results.modeAfterApproval = await page.getByTestId('mode-select').inputValue()
      // In this mode the file is written without an approval card.
      results.approvalCardsAfterApproval = allowClicks
      results.fileCreated = existsSync(join(workDir, 'b.txt'))
      results.oldNameNotCreated = !existsSync(join(workDir, 'a.txt'))
      await shot('5-plan-done')
    }
  }

  results.ok =
    results.stateWhileAsked === 'waiting' &&
    results.pickedOptionCameBack &&
    results.ownWordsCameBack &&
    results.firstPreviewShown === true &&
    results.pointedPreviewShown === true &&
    results.previewAnswerCameBack &&
    results.firstPlan === 'plan' &&
    results.stateWhilePlanShown === 'waiting' &&
    results.planRenderedAsList &&
    results.secondPlan === 'plan' &&
    results.secondPlanMentionsB &&
    results.nothingWrittenBeforeApproval &&
    results.modeAfterApproval === 'acceptEdits' &&
    results.fileCreated === true
} catch (error) {
  results.ok = false
  results.error = String(error)
  await shot('error').catch(() => {})
} finally {
  await app.close().catch(() => {})
}

console.log('UI_CHECK_PARITY ' + JSON.stringify(results, null, 2))
process.exit(results.ok ? 0 : 1)
