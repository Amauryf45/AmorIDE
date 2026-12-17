import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launch, type AppWindow } from './window'

// A tasks folder that does not exist yet: the board says so, with "Try again".
const parent = mkdtempSync(join(tmpdir(), 'amoride-retry-'))
const tasks = join(parent, 'tasks')

let w: AppWindow
beforeAll(async () => {
  w = await launch()
})
afterAll(async () => {
  await w?.app.close()
  rmSync(parent, { recursive: true, force: true })
})

describe('every error can be retried (3.6)', () => {
  it('a board whose folder could not be read reads it again on "Try again"', async () => {
    await w.page.getByTestId('tasks-folder-input').fill(tasks)
    await w.page.getByTestId('tasks-folder-use').click()
    await w.page.getByTestId('board-error').waitFor()

    mkdirSync(join(tasks, 'T-1'), { recursive: true })
    writeFileSync(join(tasks, 'T-1', 'plan.md'), '---\nid: T-1\ntitle: Back\nstatus: todo\n---\n')
    await w.page.getByTestId('board-retry').click()
    await w.page.locator('[data-testid="task-column"][data-task="T-1"]').waitFor()
    expect(await w.page.getByTestId('board-error').count()).toBe(0)
  })
})
