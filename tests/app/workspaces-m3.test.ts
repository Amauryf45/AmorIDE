import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launch, type AppWindow } from './window'

// A made-up repo of projects: one folder each, a README with a Status line.
const repo = realpathSync(mkdtempSync(join(tmpdir(), 'amoride-repo-')))
for (const [name, title, status] of [
  ['alpha', 'Alpha app', 'shipped'],
  ['beta', 'Beta tool', 'in-progress'],
  ['gamma', 'Gamma idea', 'todo']
]) {
  mkdirSync(join(repo, name))
  writeFileSync(join(repo, name, 'README.md'), `# ${title}\n\nStatus: ${status}\n`)
}
// Personal projects: a README each, with a free-text status.
const projects = realpathSync(mkdtempSync(join(tmpdir(), 'amoride-projects-')))
mkdirSync(join(projects, 'garden'))
writeFileSync(
  join(projects, 'garden', 'README.md'),
  '# Garden\n\n**Status:** Active, planting in spring.\n'
)

let w: AppWindow
beforeAll(async () => {
  w = await launch()
})
afterAll(async () => {
  await w?.app.close()
  rmSync(repo, { recursive: true, force: true })
  rmSync(projects, { recursive: true, force: true })
})

const tabs = (): Promise<string[]> => w.page.getByTestId('workspace').allInnerTexts()
const dialog = (): ReturnType<AppWindow['page']['getByTestId']> =>
  w.page.getByTestId('workspace-dialog')

describe('workspaces made from a folder (3.3, 3.4, 3.5)', () => {
  it('reads personal projects from their READMEs, the status shown as written', async () => {
    await w.page.getByTestId('workspace-new').click()
    await dialog().getByTestId('workspace-folder').fill(projects)
    await dialog().getByTestId('reading-projects').check()
    await dialog().getByTestId('workspace-name').fill('Home')
    await expect
      .poll(() => dialog().getByTestId('mapping-count').innerText())
      .toBe('1 task: 1 in progress')
    await dialog().getByTestId('workspace-create').click()
    await dialog().waitFor({ state: 'detached' })

    expect(await tabs()).toEqual(['Work', 'Personal', 'Home'])
    expect(await w.page.locator('[data-workspace="home"]').getAttribute('aria-selected')).toBe(
      'true'
    )
    const card = w.page.locator('[data-testid="task-column"][data-task="garden"]')
    await card.waitFor()
    expect(await card.getAttribute('data-status')).toBe('in-progress')
    expect(await w.page.getByTestId('task-status-text').innerText()).toBe(
      'Active, planting in spring.'
    )
  })

  it('asks a thread to map a repo, previews what it finds, then makes the workspace', async () => {
    await w.page.getByTestId('workspace-new').click()
    await dialog().getByTestId('workspace-folder').fill(repo)
    await dialog().getByTestId('reading-claude').check()
    await dialog().getByTestId('workspace-map').click()

    // The thread opens with the request, and its answer carries the mapping.
    await w.page.getByTestId('thread-window').waitFor()
    await w.page.getByTestId('preview-mapping').click()
    await expect
      .poll(() => dialog().getByTestId('mapping-count').innerText())
      .toBe('3 tasks: 1 done, 1 in progress, 1 to do')
    await dialog().getByTestId('workspace-name').fill('Side repo')
    await dialog().getByTestId('workspace-create').click()
    await dialog().waitFor({ state: 'detached' })

    expect(await tabs()).toEqual(['Work', 'Personal', 'Home', 'Side repo'])
    // Done tasks wait behind "show done": the two open ones show.
    await expect.poll(() => w.page.getByTestId('task-column').count()).toBe(2)
  })

  it('says why a mapping cannot be used, and keeps nothing', async () => {
    await w.page.getByTestId('workspace-new').click()
    await dialog().getByTestId('workspace-folder').fill(join(repo, 'alpha'))
    await dialog().getByTestId('reading-contract').check()
    await dialog().getByTestId('workspace-name').fill('Nothing here')
    await dialog().getByTestId('mapping-error').waitFor()
    expect(await dialog().getByTestId('workspace-create').isDisabled()).toBe(true)
    await w.page.keyboard.press('Escape')
    expect(await tabs()).toHaveLength(4)
  })

  it('switch with ⌘ and their number, rename, and are put away', async () => {
    await w.page.keyboard.press('Meta+1')
    expect(await w.page.locator('[data-workspace="main"]').getAttribute('aria-selected')).toBe(
      'true'
    )
    await w.page.keyboard.press('Meta+3')
    // The mapping thread was started there, and is still open in front of it.
    await w.page.getByTestId('close-window').click()
    await w.page.getByTestId('app-menu').click()
    await w.page.getByTestId('workspace-rename-open').click()
    await dialog().getByTestId('workspace-name').fill('Home sweet home')
    await dialog().getByTestId('workspace-rename').click()
    await expect.poll(tabs).toEqual(['Work', 'Personal', 'Home sweet home', 'Side repo'])

    await w.page.getByTestId('app-menu').click()
    await w.page.getByTestId('workspace-hide-open').click()
    await dialog().getByTestId('workspace-hide').click()
    await expect.poll(tabs).toEqual(['Work', 'Personal', 'Side repo'])
  })
})
