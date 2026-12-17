import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launch, type AppWindow } from './window'

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'tasks')

// A copy of the made-up tasks, so the tests can change files on disk.
const folder = mkdtempSync(join(tmpdir(), 'amoride-board-app-'))
const tasksDir = join(folder, 'tasks')
cpSync(fixtures, tasksDir, { recursive: true })
mkdirSync(join(tasksDir, 'DEMO-107-done'))
writeFileSync(
  join(tasksDir, 'DEMO-107-done', 'plan.md'),
  '---\nid: DEMO-107\ntitle: Something finished long ago\nstatus: done\n---\n'
)

let w: AppWindow
beforeAll(async () => {
  w = await launch()
})
afterAll(async () => {
  await w?.app.close()
  rmSync(folder, { recursive: true, force: true })
})

const columns = (): ReturnType<AppWindow['page']['getByTestId']> =>
  w.page.getByTestId('task-column')
const column = (title: string): ReturnType<AppWindow['page']['locator']> =>
  columns().filter({ hasText: title })
const detail = (): ReturnType<AppWindow['page']['getByTestId']> => w.page.getByTestId('task-detail')
const back = async (): Promise<void> => {
  if ((await detail().count()) > 0) await w.page.getByTestId('task-back').click()
}

describe('the task dashboard', () => {
  it('asks where the tasks are, and refuses a folder that is not a full path', async () => {
    await w.page.getByTestId('board').waitFor()
    expect(await w.page.getByTestId('board').innerText()).toContain(
      'Choose the folder your tasks are in'
    )

    await w.page.getByTestId('tasks-folder-input').fill('tasks')
    await w.page.getByTestId('tasks-folder-use').click()
    await w.page.getByText('Give the folder as a full path.').waitFor()
  })

  it('shows one column per open task, by status, with the steps done (K1)', async () => {
    await w.page.getByTestId('tasks-folder-input').fill(tasksDir)
    await w.page.getByTestId('tasks-folder-use').click()
    await columns().first().waitFor()

    expect(
      await columns().evaluateAll((all) => all.map((c) => c.getAttribute('data-status')))
    ).toEqual(['in-progress', 'in-progress', 'unknown', 'unknown', 'unknown'])
    expect(await w.page.locator('h1').first().innerText()).toBe('5 open tasks')
    expect(
      await column('Add a dark mode to the demo app').getByTestId('task-progress').innerText()
    ).toBe('1 / 3')
    expect(await column('Speed up the demo search').getByTestId('task-progress').innerText()).toBe(
      '1 / 4'
    )
    // A task that could not be read fully is shown, and says so.
    expect(await column('A plan with broken frontmatter').innerText()).toContain('Not fully read')
  })

  it('keeps done tasks out of the way until asked', async () => {
    expect(await column('Something finished long ago').count()).toBe(0)
    // The button comes after the columns, like "load more".
    const after = await w.page
      .getByTestId('show-closed')
      .evaluate((button) =>
        [...document.querySelectorAll('[data-testid="task-column"]')].every(
          (c) => c.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING
        )
      )
    expect(after).toBe(true)
    await w.page.getByTestId('show-closed').click()
    expect(await column('Something finished long ago').count()).toBe(1)
    // A task without steps is one block in its own status.
    expect(
      await column('Something finished long ago')
        .getByTestId('task-single-block')
        .getAttribute('data-status')
    ).toBe('done')
    expect(await w.page.getByTestId('show-closed').innerText()).toContain('Hide')
    await w.page.getByTestId('show-closed').click()
    expect(await column('Something finished long ago').count()).toBe(0)
  })

  it('sorts the columns, and turns the order around on a second click', async () => {
    const titles = (): Promise<string[]> =>
      columns().evaluateAll((all) =>
        all.map((c) => c.querySelector('.task-title')?.textContent ?? '')
      )
    const byName = [...(await titles())].sort((a, b) => a.localeCompare(b))
    const name = w.page.locator('[data-testid="task-sort"][data-sort="title"]')
    await name.click()
    expect(await titles()).toEqual(byName)
    await name.click()
    expect(await name.getAttribute('data-reversed')).toBe('true')
    expect(await titles()).toEqual([...byName].reverse())
    // Back to the default order for the tests after this one.
    await w.page.locator('[data-testid="task-sort"][data-sort="status"]').click()
    expect(
      await columns().evaluateAll((all) => all.map((c) => c.getAttribute('data-status')))
    ).toEqual(['in-progress', 'in-progress', 'unknown', 'unknown', 'unknown'])
  })

  it('links the ticket once the workspace has a ticket link, and each step to its PRs', async () => {
    await w.page.getByTestId('app-menu').click()
    await w.page.getByTestId('ticket-url-open').click()
    const input = w.page.getByTestId('ticket-url-input')
    await input.fill('https://tickets.example.com/browse')
    await w.page.getByTestId('ticket-url-save').click()
    expect(await w.page.getByTestId('ticket-url-error').innerText()).toContain('{id}')
    await input.fill('https://tickets.example.com/browse/{id}')
    await w.page.getByTestId('ticket-url-save').click()
    await w.page.getByTestId('ticket-url-dialog').waitFor({ state: 'detached' })

    // On the card: the ticket opens in the browser, apart from the card.
    const onCard = w.page.locator('[data-testid="task-ticket"]', { hasText: 'DEMO-101' })
    expect(await onCard.getAttribute('href')).toBe('https://tickets.example.com/browse/DEMO-101')

    // In the task view, and a step's PRs beside its row and above its file.
    await column('Add a dark mode to the demo app').click()
    expect(await w.page.getByTestId('task-view-ticket').getAttribute('href')).toBe(
      'https://tickets.example.com/browse/DEMO-101'
    )
    await w.page.getByTestId('steps-toggle').click()
    const pr = w.page.getByTestId('steps-menu').getByTestId('step-pr').first()
    expect(await pr.innerText()).toBe('PR 5')
    expect(await pr.getAttribute('href')).toBe('https://example.com/demo/pull/5')
    await w.page.getByTestId('subtask').first().click()
    await w.page.getByTestId('task-step-file').waitFor()
    await w.page.getByTestId('steps-menu').waitFor({ state: 'detached' })
    // A step shows only its own PR, not the task's.
    expect(await w.page.getByTestId('task-detail').getByTestId('step-pr').count()).toBe(1)
    expect(await w.page.getByTestId('task-detail').getByTestId('task-pr').count()).toBe(0)
    await back()
  })

  it('opens a task on its own sheet: its steps and its rendered plan (K2)', async () => {
    await column('Add a dark mode to the demo app').click()
    await detail().waitFor()
    // The plan takes the sheet; the steps open from the top left, over it.
    expect(await w.page.getByTestId('steps-menu').count()).toBe(0)
    await w.page.getByTestId('steps-toggle').click()

    const steps = await w.page
      .getByTestId('subtask')
      .evaluateAll((all) => all.map((item) => [item.getAttribute('data-status'), item.textContent]))
    expect(steps.map(([status]) => status)).toEqual(['done', 'in-progress', 'todo', 'dropped'])
    expect(steps[1][1]).toContain('t1.2')
    expect(steps[1][1]).toContain('Toggle in the settings')

    // Esc closes the steps first, and leaves the task open.
    await w.page.keyboard.press('Escape')
    await w.page.getByTestId('steps-menu').waitFor({ state: 'detached' })
    expect(await detail().count()).toBe(1)

    const plan = w.page.getByTestId('task-plan')
    await plan.locator('h1').waitFor()
    expect(await plan.locator('h1').innerText()).toBe('Plan: dark mode')
    // Rendered, and without the frontmatter.
    expect(await plan.innerText()).not.toContain('status: in-progress')
    // The plan shows the task's PRs.
    expect(
      await detail()
        .getByTestId('task-pr')
        .evaluateAll((all) => all.map((a) => a.getAttribute('href')))
    ).toEqual(['https://example.com/demo/pull/7', 'https://example.com/demo/pull/9'])

    // The spec beside the plan shows in its place, and the plan comes back.
    await detail().getByTestId('show-spec').click()
    const spec = w.page.getByTestId('task-spec')
    await spec.locator('h1').waitFor()
    expect(await spec.locator('h1').innerText()).toBe('Spec: the night theme')
    await detail().getByTestId('show-plan-page').click()
    await plan.locator('h1').waitFor()

    // Picking a step shows its file instead of the plan, and closes the steps.
    await w.page.getByTestId('steps-toggle').click()
    await w.page.getByTestId('subtask').nth(1).click()
    await w.page.getByTestId('task-step-file').waitFor()
    await w.page.getByTestId('steps-menu').waitFor({ state: 'detached' })
    await w.page.getByTestId('show-plan').click()
    await w.page.getByTestId('task-plan').waitFor()
    // Esc goes back to the dashboard.
    await w.page.keyboard.press('Escape')
    await detail().waitFor({ state: 'detached' })
  })

  it('opens the steps when the pointer rests on the rail, and closes them when it leaves', async () => {
    await column('Add a dark mode to the demo app').click()
    await detail().waitFor()
    const rail = w.page.getByTestId('steps-toggle')
    // The rail shows a block per step and how many are done.
    expect(await rail.getByTestId('task-progress').innerText()).toBe('1/3')

    await rail.hover()
    await w.page.getByTestId('steps-menu').waitFor()
    // The rail grows into the list: the list opens over it, from its left edge.
    await w.page.waitForTimeout(450)
    const railBox = (await rail.boundingBox())!
    const menuBox = (await w.page.getByTestId('steps-menu').boundingBox())!
    expect(Math.abs(menuBox.x - railBox.x)).toBeLessThan(1)
    expect(menuBox.width).toBeGreaterThan(railBox.width * 5)
    // Its icon sits exactly on the rail's, so nothing jumps as the list comes and goes.
    const railIcon = await rail.locator('svg').boundingBox()
    const menuIcon = await w.page.getByTestId('steps-menu').locator('svg').first().boundingBox()
    expect(menuIcon).toEqual(railIcon)
    // Each block of the rail lands on the square at the start of its row.
    const settled = await w.page
      .getByTestId('subtask')
      .first()
      .locator('span')
      .first()
      .evaluate((square) => square.getAnimations().length === 0)
    expect(settled).toBe(true)
    // Moving onto the list keeps it open.
    await w.page.getByTestId('step-plan').hover()
    await w.page.waitForTimeout(400)
    expect(await w.page.getByTestId('steps-menu').count()).toBe(1)

    // Leaving for the document closes it.
    const box = await w.page.getByTestId('task-document').boundingBox()
    await w.page.mouse.move(box!.x + box!.width - 40, box!.y + box!.height / 2)
    await w.page.getByTestId('steps-menu').waitFor({ state: 'detached' })
    await back()
  })

  it('keeps the title at the top while the document scrolls', async () => {
    await column('Speed up the demo search').click()
    await detail().waitFor()
    // Positions are only final once the sheet's opening zoom is over.
    await detail().evaluate((sheet) =>
      Promise.all(sheet.getAnimations().map((animation) => animation.finished))
    )
    const bar = w.page.getByTestId('task-title-bar')
    expect(await bar.getAttribute('data-compact')).toBe('false')
    // Make the document long enough to scroll, then scroll it.
    await w.page.getByTestId('task-document').evaluate((doc) => {
      const filler = document.createElement('div')
      filler.style.height = '3000px'
      doc.appendChild(filler)
      doc.scrollTop = 600
      doc.dispatchEvent(new Event('scroll'))
    })
    await expect.poll(() => bar.getAttribute('data-compact')).toBe('true')
    const docTop = (await w.page.getByTestId('task-document').boundingBox())!.y
    expect(Math.abs((await bar.boundingBox())!.y - docTop)).toBeLessThan(2)
    expect(await bar.innerText()).toContain('Speed up the demo search')
    await back()
  })

  it('says what is wrong with a task it could not read fully', async () => {
    await column('A plan with broken frontmatter').click()
    const problems = w.page.getByTestId('task-problems')
    await problems.waitFor()
    expect(await problems.innerText()).toContain('plan.md: The frontmatter is not valid YAML')
    // What is wrong with each step shows in the list of steps.
    await w.page.getByTestId('steps-toggle').click()
    expect(await w.page.getByTestId('steps-menu').innerText()).toContain(
      'The status "almost" is not one of'
    )
    expect(await w.page.getByTestId('steps-menu').innerText()).toContain(
      'The file has no "**Status:**" line.'
    )
    await w.page.keyboard.press('Escape')
    await back()
  })

  it('follows a change on disk in under two seconds, without a reload (K4)', async () => {
    await column('Add a dark mode to the demo app').click()
    await w.page.getByTestId('task-plan').locator('h1').waitFor()

    const changed = Date.now()
    writeFileSync(
      join(tasksDir, 'DEMO-101-contract', 'subtasks', 't1.2-toggle.md'),
      '---\nid: t1.2\ntitle: Toggle in the settings\nstatus: done\n---\n'
    )
    await expect
      .poll(
        () => column('Add a dark mode to the demo app').getByTestId('task-progress').innerText(),
        {
          timeout: 2000
        }
      )
      .toBe('2 / 3')
    expect(Date.now() - changed).toBeLessThan(2000)
    await w.page.getByTestId('steps-toggle').click()
    expect(await w.page.getByTestId('subtask').nth(1).getAttribute('data-status')).toBe('done')
    await w.page.keyboard.press('Escape')

    // The plan shown is read again too.
    writeFileSync(
      join(tasksDir, 'DEMO-101-contract', 'plan.md'),
      '---\nid: DEMO-101\ntitle: Add a dark mode to the demo app\nstatus: in-review\n---\n\n# Plan, second version\n'
    )
    await expect
      .poll(() => w.page.getByTestId('task-plan').innerText(), { timeout: 2000 })
      .toContain('Plan, second version')
    expect(await column('Add a dark mode to the demo app').getAttribute('data-status')).toBe(
      'in-review'
    )
    await back()
  })

  it('opens the steps with the selected one at the top of the list', async () => {
    // A closed task, so the other tests keep their five open columns.
    const long = join(tasksDir, 'DEMO-120-long')
    mkdirSync(join(long, 'subtasks'), { recursive: true })
    writeFileSync(
      join(long, 'plan.md'),
      '---\nid: DEMO-120\ntitle: A long task\nstatus: done\n---\n'
    )
    for (let n = 1; n <= 30; n++)
      writeFileSync(
        join(long, 'subtasks', `t${n}-step.md`),
        `---\nid: t${n}\ntitle: Step number ${n}\nstatus: done\n---\n`
      )
    await w.page.getByTestId('show-closed').click()
    await column('A long task').click()
    await w.page.getByTestId('steps-toggle').click()
    await w.page.getByTestId('subtask').filter({ hasText: 'Step number 15' }).click()
    await w.page.getByTestId('steps-menu').waitFor({ state: 'detached' })

    await w.page.getByTestId('steps-toggle').click()
    await w.page.waitForTimeout(500)
    const list = (await w.page.locator('[data-steps-list]').boundingBox())!
    const picked = (await w.page
      .getByTestId('subtask')
      .filter({ hasText: 'Step number 15' })
      .boundingBox())!
    expect(Math.abs(picked.y - list.y)).toBeLessThan(20)

    await w.page.keyboard.press('Escape')
    await w.page.getByTestId('steps-menu').waitFor({ state: 'detached' })
    await back()
    await w.page.getByTestId('show-closed').click()
  })
})

describe('threads and tasks', () => {
  it('shows on a task that a thread needs me, and opens that thread from the task (K1, K3)', async () => {
    await w.newThread()
    await w.page.getByTestId('task-link').selectOption('DEMO-101')
    await w.send('scenario: approval')
    // A thread with a task asks, before its first message, whether Claude is told about it.
    await w.page.getByTestId('task-note-no').click()
    await w.waitForState('waiting')
    await w.closeWindow()

    // On the dashboard, the task says a thread needs me.
    const task = column('Add a dark mode to the demo app')
    await expect.poll(() => task.getByTestId('task-column-state').innerText()).toBe('Needs you')

    // Opened, the dock shows its threads only.
    await task.click()
    const linked = w.page.getByTestId('thread-row')
    expect(await linked.count()).toBe(1)
    expect(await linked.innerText()).toContain('Needs you')

    // One click, and the thread is up with its approval card.
    await linked.click()
    await w.page.getByTestId('approval').waitFor()
    expect(await w.state()).toBe('waiting')
    await w.page.getByTestId('allow').click()
    await w.waitForState('idle')
  })

  it('follows the thread while the dashboard shows, and drops the link when asked', async () => {
    await w.closeWindow()
    await back()
    const task = column('Add a dark mode to the demo app')
    // An idle thread puts no badge on its task, but stays listed under it.
    await expect.poll(() => task.getByTestId('task-column-state').count()).toBe(0)
    const under = w.page.getByTestId('column-thread')
    expect(await under.count()).toBe(1)

    await under.click()
    expect(await w.page.getByTestId('task-link').inputValue()).toBe('DEMO-101')
    await w.page.getByTestId('task-link').selectOption('')
    await w.closeWindow()
    await expect.poll(() => w.page.getByTestId('column-thread').count()).toBe(0)
  })
})

describe('the tasks folder', () => {
  it('says so when the folder does not exist, and can be changed back', async () => {
    await w.page.getByTestId('app-menu').click()
    await w.page.getByTestId('change-folder').click()
    await w.page.getByTestId('tasks-folder-input').fill('/nowhere/at/all')
    await w.page.getByTestId('tasks-folder-use').click()
    await w.page.getByTestId('board-error').waitFor()
    expect(await w.page.getByTestId('board-error').innerText()).toContain(
      'The tasks folder does not exist'
    )

    await w.page.getByTestId('app-menu').click()
    await w.page.getByTestId('change-folder').click()
    await w.page.getByTestId('tasks-folder-input').fill(tasksDir)
    await w.page.getByTestId('tasks-folder-use').click()
    await columns().first().waitFor()
    expect(await columns().count()).toBe(5)
  })
})
