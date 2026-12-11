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

const rows = (): ReturnType<AppWindow['page']['getByTestId']> => w.page.getByTestId('task-row')
const row = (title: string): ReturnType<AppWindow['page']['locator']> =>
  rows().filter({ hasText: title })
const detail = (): ReturnType<AppWindow['page']['getByTestId']> => w.page.getByTestId('task-detail')

describe('the task board', () => {
  it('asks where the tasks are, and refuses a folder that is not a full path', async () => {
    await w.page.getByTestId('board').waitFor()
    expect(await w.page.getByTestId('board').innerText()).toContain(
      'Choose the folder your tasks are in'
    )

    await w.page.getByTestId('tasks-folder-input').fill('tasks')
    await w.page.getByTestId('tasks-folder-use').click()
    await w.page.getByText('Give the folder as a full path.').waitFor()
  })

  it('lists the open tasks by status, with their progress (K1)', async () => {
    await w.page.getByTestId('tasks-folder-input').fill(tasksDir)
    await w.page.getByTestId('tasks-folder-use').click()
    await rows().first().waitFor()

    const groups = await w.page
      .getByTestId('task-group')
      .evaluateAll((all) =>
        all.map((group) => [
          group.getAttribute('data-status'),
          group.querySelectorAll('[data-testid="task-row"]').length
        ])
      )
    expect(groups).toEqual([
      ['in-progress', 2],
      ['unknown', 3]
    ])
    expect(
      await row('Add a dark mode to the demo app').getByTestId('task-progress').innerText()
    ).toBe('1 of 3')
    expect(await row('Speed up the demo search').getByTestId('task-progress').innerText()).toBe(
      '1 of 4'
    )
    // A task that could not be read fully is listed, and says so.
    expect(await row('A plan with broken frontmatter').innerText()).toContain('Not fully read')
  })

  it('keeps done tasks out of the way until asked', async () => {
    expect(await row('Something finished long ago').count()).toBe(0)
    await w.page.getByTestId('show-closed').check()
    expect(await row('Something finished long ago').count()).toBe(1)
    await w.page.getByTestId('show-closed').uncheck()
    expect(await row('Something finished long ago').count()).toBe(0)
  })

  it('shows the subtasks and the rendered plan of the selected task (K2)', async () => {
    await row('Add a dark mode to the demo app').click()
    await detail().waitFor()

    const subtasks = await w.page
      .getByTestId('subtask')
      .evaluateAll((all) => all.map((item) => [item.getAttribute('data-status'), item.textContent]))
    expect(subtasks.map(([status]) => status)).toEqual(['done', 'in-progress', 'todo', 'dropped'])
    expect(subtasks[1][1]).toContain('t1.2')
    expect(subtasks[1][1]).toContain('Toggle in the settings')

    const plan = w.page.getByTestId('task-plan')
    await plan.locator('h1').waitFor()
    expect(await plan.locator('h1').innerText()).toBe('Plan: dark mode')
    // Rendered, and without the frontmatter.
    expect(await plan.innerText()).not.toContain('status: in-progress')
    expect(await detail().innerText()).toContain('https://example.com/demo/pull/7')
  })

  it('says what is wrong with a task it could not read fully', async () => {
    await row('A plan with broken frontmatter').click()
    const problems = w.page.getByTestId('task-problems')
    await problems.waitFor()
    expect(await problems.innerText()).toContain('plan.md: The frontmatter is not valid YAML')
    expect(await detail().innerText()).toContain('The status "almost" is not one of')
    expect(await detail().innerText()).toContain('The file has no "**Status:**" line.')
  })

  it('follows a change on disk in under two seconds, without a reload (K4)', async () => {
    await row('Add a dark mode to the demo app').click()
    await w.page.getByTestId('task-plan').locator('h1').waitFor()

    const changed = Date.now()
    writeFileSync(
      join(tasksDir, 'DEMO-101-contract', 'subtasks', 't1.2-toggle.md'),
      '---\nid: t1.2\ntitle: Toggle in the settings\nstatus: done\n---\n'
    )
    await expect
      .poll(() => row('Add a dark mode to the demo app').getByTestId('task-progress').innerText(), {
        timeout: 2000
      })
      .toBe('2 of 3')
    expect(Date.now() - changed).toBeLessThan(2000)
    expect(await w.page.getByTestId('subtask').nth(1).getAttribute('data-status')).toBe('done')

    // The plan shown is read again too.
    writeFileSync(
      join(tasksDir, 'DEMO-101-contract', 'plan.md'),
      '---\nid: DEMO-101\ntitle: Add a dark mode to the demo app\nstatus: in-review\n---\n\n# Plan, second version\n'
    )
    await expect
      .poll(() => w.page.getByTestId('task-plan').innerText(), { timeout: 2000 })
      .toContain('Plan, second version')
    expect(await row('Add a dark mode to the demo app').getAttribute('data-status')).toBe(
      'in-review'
    )
  })
})

describe('threads and tasks', () => {
  it('shows on a task the state of the thread linked to it, and jumps to that thread (K1, K3)', async () => {
    await w.newThread()
    await w.page.getByTestId('task-link').selectOption('DEMO-101')
    await w.send('scenario: approval')
    // A thread with a task asks, before its first message, whether Claude is told about it.
    await w.page.getByTestId('task-note-no').click()
    await w.waitForState('waiting')

    // Back on the board, the task says a thread needs me.
    await w.page.getByTestId('show-board').click()
    const task = row('Add a dark mode to the demo app')
    await expect.poll(() => task.getByTestId('task-row-thread').innerText()).toBe('Needs you')

    await task.click()
    const linked = w.page.getByTestId('task-thread')
    expect(await linked.count()).toBe(1)
    expect(await linked.innerText()).toContain('Needs you')

    // One click, and the thread is in front with its approval card.
    await linked.click()
    await w.page.getByTestId('approval').waitFor()
    expect(await w.state()).toBe('waiting')
    await w.page.getByTestId('allow').click()
    await w.waitForState('idle')
  })

  it('follows the thread while the board is shown, and drops the link when asked', async () => {
    await w.page.getByTestId('show-board').click()
    const task = row('Add a dark mode to the demo app')
    await expect.poll(() => task.getByTestId('task-row-thread').innerText()).toBe('Idle')

    await task.click()
    await w.page.getByTestId('task-thread').click()
    expect(await w.page.getByTestId('task-link').inputValue()).toBe('DEMO-101')
    await w.page.getByTestId('task-link').selectOption('')
    await w.page.getByTestId('show-board').click()
    await expect.poll(() => task.getByTestId('task-row-thread').count()).toBe(0)
  })
})

describe('the tasks folder', () => {
  it('says so when the folder does not exist, and can be changed back', async () => {
    await w.page.getByTestId('show-board').click()
    await w.page.getByTestId('change-folder').click()
    await w.page.getByTestId('tasks-folder-input').fill('/nowhere/at/all')
    await w.page.getByTestId('tasks-folder-use').click()
    await w.page.getByTestId('board-error').waitFor()
    expect(await w.page.getByTestId('board-error').innerText()).toContain(
      'The tasks folder does not exist'
    )

    await w.page.getByTestId('change-folder').click()
    await w.page.getByTestId('tasks-folder-input').fill(tasksDir)
    await w.page.getByTestId('tasks-folder-use').click()
    await rows().first().waitFor()
    expect(await rows().count()).toBe(5)
  })
})
