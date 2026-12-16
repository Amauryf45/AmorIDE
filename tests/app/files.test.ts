import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launch, type AppWindow } from './window'

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'tasks')

// A copy of the made-up tasks: its folder is one the workspace shows files of.
const folder = mkdtempSync(join(tmpdir(), 'amoride-files-app-'))
const tasksDir = join(folder, 'tasks')
cpSync(fixtures, tasksDir, { recursive: true })
writeFileSync(
  join(tasksDir, 'README.md'),
  '# About these tasks\n\nSee [the dark mode plan](DEMO-101-contract/plan.md).\n\n![a dot](dot.png)\n'
)
// A one-pixel image next to it.
writeFileSync(
  join(tasksDir, 'dot.png'),
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  )
)

let w: AppWindow
beforeAll(async () => {
  w = await launch()
  await w.page.getByTestId('tasks-folder-input').fill(tasksDir)
  await w.page.getByTestId('tasks-folder-use').click()
  await w.page.getByTestId('task-column').first().waitFor()
})
afterAll(async () => {
  await w?.app.close()
  rmSync(folder, { recursive: true, force: true })
})

const entry = (name: string): ReturnType<AppWindow['page']['locator']> =>
  w.page.locator(`[data-testid="file-entry"][data-path$="/${name}"]`)

describe('the files of a workspace (M2)', () => {
  it('shows its tasks folder as a tree, folders first (2.1)', async () => {
    await w.page.getByTestId('view-files').click()
    await w.page.getByTestId('files').waitFor()
    await entry('DEMO-101-contract').waitFor()
    const kinds = await w.page
      .getByTestId('file-entry')
      .evaluateAll((all) => all.map((e) => e.getAttribute('data-kind')))
    expect(kinds.indexOf('file')).toBeGreaterThan(kinds.lastIndexOf('dir'))
    expect(await w.page.getByTestId('files-root').inputValue()).toContain('tasks')
  })

  it('renders a Markdown file, and shows its raw text on demand (2.3, R1)', async () => {
    await entry('DEMO-101-contract').click()
    await entry('DEMO-101-contract/plan.md').click()
    const rendered = w.page.getByTestId('md-rendered')
    await rendered.locator('h1').waitFor()
    expect(await rendered.locator('h1').innerText()).toBe('Plan: dark mode')
    // The frontmatter is apart, folded, not run into the text.
    expect(await rendered.innerText()).not.toContain('status: in-progress')
    await w.page.getByTestId('md-frontmatter').waitFor()

    await w.page.getByTestId('md-raw').click()
    await w.page.getByTestId('code-text').waitFor()
    expect(await w.page.getByTestId('code-text').innerText()).toContain('# Plan: dark mode')
    await w.page.getByTestId('md-raw').click()
    await rendered.waitFor()
  })

  it('opens files as tabs, and closes them (2.2)', async () => {
    await entry('DEMO-101-contract/subtasks').click()
    await entry('t1.2-toggle.md').click()
    await expect.poll(() => w.page.getByTestId('file-tab').count()).toBe(2)
    expect(await w.page.getByTestId('viewer-path').innerText()).toBe(
      'DEMO-101-contract/subtasks/t1.2-toggle.md'
    )
    await w.page.getByTestId('file-tab-close').last().click()
    await expect.poll(() => w.page.getByTestId('file-tab').count()).toBe(1)
  })

  it('opens a file a relative link of a Markdown file points to', async () => {
    await entry('README.md').click()
    // Its image, next to it, shows.
    const image = w.page.getByTestId('md-rendered').locator('img')
    await expect
      .poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
      .toBe(1)
    await w.page.getByTestId('md-rendered').getByText('the dark mode plan').click()
    await expect
      .poll(() => w.page.getByTestId('viewer-path').innerText())
      .toBe('DEMO-101-contract/plan.md')
  })

  it('searches the folder and opens a file at the line found (2.4, F2)', async () => {
    const started = Date.now()
    await w.page.getByTestId('files-search').fill('toggle in the settings')
    await w.page.getByTestId('search-hit').first().waitFor()
    expect(Date.now() - started).toBeLessThan(1500)
    await w.page.getByTestId('search-hit').first().click()
    await expect
      .poll(() => w.page.getByTestId('viewer-path').innerText())
      .toContain('t1.2-toggle.md')
    // Found at a line: the raw text shows, where lines are.
    await w.page.getByTestId('code-text').waitFor()

    // Esc clears the search and gives the tree back.
    await w.page.getByTestId('files-search').press('Escape')
    await entry('DEMO-101-contract').waitFor()
  })

  it('filters the search as VS Code does, the filters folding away (search filters)', async () => {
    const files = async (): Promise<string[]> =>
      (await w.page.getByTestId('search-hit').count()) === 0
        ? []
        : (await w.page.locator('[data-testid="search-results"] h3').allInnerTexts()).sort()
    await w.page.getByTestId('files-search').fill('dark mode')
    await expect.poll(files).toEqual(['DEMO-101-contract/plan.md', 'README.md'])

    // Match case: nothing writes it with capitals.
    await w.page.getByTestId('files-search').fill('Dark Mode')
    await w.page.getByTestId('search-hit').first().waitFor()
    await w.page.getByTestId('search-case').click()
    await w.page.getByTestId('search-empty').waitFor()
    await w.page.getByTestId('search-case').click()

    // The filters show on demand, and keep working once hidden.
    expect(await w.page.getByTestId('search-include').count()).toBe(0)
    await w.page.getByTestId('search-filters').click()
    await w.page.getByTestId('search-include').fill('*.md')
    await w.page.getByTestId('search-exclude').fill('DEMO-101-contract')
    await expect.poll(files).toEqual(['README.md'])
    await w.page.getByTestId('search-filters').click()
    await w.page.getByTestId('search-filters-on').waitFor()
    expect(await files()).toEqual(['README.md'])

    // Back to a plain search, and the tree.
    await w.page.getByTestId('search-filters').click()
    await w.page.getByTestId('search-include').fill('')
    await w.page.getByTestId('search-exclude').fill('')
    await w.page.getByTestId('search-filters').click()
    await w.page.getByTestId('files-search').press('Escape')
    await entry('DEMO-101-contract').waitFor()
  })

  it('follows a file added on disk', async () => {
    writeFileSync(join(tasksDir, 'added-later.md'), '# New\n')
    await entry('added-later.md').waitFor({ timeout: 3000 })
  })

  it('opens a file Claude names in a thread, at its line (2.5, F1)', async () => {
    await w.newThread('', undefined, tasksDir)
    await w.send('Look at `README.md:3` and `not-there.md`')
    const reply = w.page.getByTestId('messages')
    await reply.getByText('You said:').waitFor()
    // Only the file that exists is a link.
    await reply.getByTestId('file-link').waitFor()
    expect(await reply.getByTestId('file-link').count()).toBe(1)
    await reply.getByTestId('file-link').click()
    await w.page.getByTestId('thread-window').waitFor({ state: 'detached' })
    await expect.poll(() => w.page.getByTestId('viewer-path').innerText()).toBe('README.md')
    await w.page.getByTestId('code-text').waitFor()
  })

  it('offers the files of the thread\'s folder after "@" (2.10)', async () => {
    await w.newThread('', undefined, tasksDir)
    await w.input.pressSequentially('Read @tokens')
    const menu = w.page.getByTestId('mention-menu')
    await menu.getByTestId('mention-option').first().waitFor()
    expect(await menu.getByTestId('mention-option').first().innerText()).toContain('t1.1-tokens.md')
    await w.input.press('Enter')
    expect(await w.input.inputValue()).toBe('Read @DEMO-101-contract/subtasks/t1.1-tokens.md ')
    await menu.waitFor({ state: 'detached' })

    // Esc closes the menu only; the thread window stays.
    await w.input.pressSequentially('and @')
    await menu.waitFor()
    await w.input.press('Escape')
    await menu.waitFor({ state: 'detached' })
    expect(await w.page.getByTestId('thread-window').count()).toBe(1)
    await w.closeWindow()
  })

  it('goes back to the tasks', async () => {
    await w.page.getByTestId('view-board').click()
    await w.page.getByTestId('task-column').first().waitFor()
  })
})
