import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { readTask, readTasks } from './reader'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const fixtures = join(repo, 'tests', 'fixtures', 'tasks')

const folders: string[] = []
/** A folder of its own for one test, removed after it. */
function tempFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), 'amoride-tasks-'))
  folders.push(folder)
  return folder
}
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

describe('a folder of tasks', () => {
  it('gives one task per folder, in name order, without hidden folders and loose files', async () => {
    const tasks = await readTasks(fixtures)
    expect(tasks.map((task) => task.folder.slice(fixtures.length + 1))).toEqual([
      'DEMO-101-contract',
      'DEMO-102-legacy',
      'DEMO-103-broken',
      'DEMO-104-spec-only',
      'DEMO-105-empty'
    ])
  })

  it('says so on both tasks when two of them have the same id', async () => {
    const root = tempFolder()
    for (const name of ['first', 'second', 'third']) {
      mkdirSync(join(root, name))
      const id = name === 'third' ? 'other' : 'same'
      writeFileSync(
        join(root, name, 'plan.md'),
        `---\nid: ${id}\ntitle: ${name}\nstatus: todo\n---\n`
      )
    }
    const tasks = await readTasks(root)
    expect(tasks.map((task) => task.problems)).toEqual([
      ['Another task has the same id, same.'],
      ['Another task has the same id, same.'],
      []
    ])
  })

  it('says so when the folder does not exist', async () => {
    await expect(readTasks(join(fixtures, 'nowhere'))).rejects.toThrow(
      'The tasks folder does not exist'
    )
  })
})

describe('a task in the contract format', () => {
  it('is read with its fields, its subtasks in order, and its progress', async () => {
    const task = await readTask(join(fixtures, 'DEMO-101-contract'))
    expect(task).toMatchObject({
      id: 'DEMO-101',
      title: 'Add a dark mode to the demo app',
      status: 'in-progress',
      format: 'contract',
      entryFile: 'plan.md',
      specFile: 'spec.md',
      updated: '2026-01-15',
      jira: ['DEMO-101'],
      prs: ['https://example.com/demo/pull/7', 'https://example.com/demo/pull/9'],
      problems: []
    })
    // t1.10 comes after t1.2, and the file that is not Markdown is not a subtask.
    expect(task.subtasks.map((subtask) => [subtask.id, subtask.status])).toEqual([
      ['t1.1', 'done'],
      ['t1.2', 'in-progress'],
      ['t1.10', 'todo'],
      ['t2.1', 'dropped']
    ])
    expect(task.subtasks[0]).toEqual({
      id: 't1.1',
      title: 'Colour tokens',
      status: 'done',
      file: join('subtasks', 't1.1-tokens.md'),
      prs: ['https://example.com/demo/pull/5'],
      problems: []
    })
    // A step's PRs are read like the task's, and an older step's from its PR line.
    const legacy = await readTask(join(fixtures, 'DEMO-102-legacy'))
    expect(legacy.subtasks[0].prs).toEqual(['https://example.com/demo/pull/3'])
    // The dropped subtask is not work left to do.
    expect(task.progress).toEqual({ done: 1, total: 3 })
  })
})

describe('a task in the older format', () => {
  it('is read into the same shape, with its status worked out from its subtasks', async () => {
    const task = await readTask(join(fixtures, 'DEMO-102-legacy'))
    expect(task).toMatchObject({
      id: 'DEMO-102-legacy',
      title: 'DEMO-102: Speed up the demo search',
      status: 'in-progress',
      format: 'legacy',
      entryFile: 'plan.md',
      updated: '2026-01-20',
      jira: ['DEMO-102'],
      prs: [],
      problems: []
    })
    expect(task.subtasks.map((subtask) => [subtask.id, subtask.title, subtask.status])).toEqual([
      ['t1', 'T1 Measure the search', 'done'],
      ['t2.1', 'T2.1 Add an index', 'in-progress'],
      ['t2.2a', 'T2.2a Cache the results', 'todo'],
      ['t2.2b', 'T2.2b Warm the cache', 'dropped'],
      ['t3', 'T3 Review', 'in-review']
    ])
    expect(task.progress).toEqual({ done: 1, total: 4 })
  })

  it('is read from spec.md when it has no plan, with a status nobody can know', async () => {
    const task = await readTask(join(fixtures, 'DEMO-104-spec-only'))
    expect(task).toMatchObject({
      title: 'DEMO-104: An idea not planned yet',
      status: 'unknown',
      entryFile: 'spec.md',
      specFile: undefined,
      jira: ['DEMO-104'],
      subtasks: [],
      progress: { done: 0, total: 0 },
      problems: []
    })
  })

  it.each([
    [['done', 'done'], 'done'],
    [['done', 'dropped'], 'done'],
    [['todo', 'todo'], 'todo'],
    [['todo', 'done'], 'in-progress'],
    [['todo', 'in review'], 'in-progress'],
    [['[-] cancelled', '[x] dropped'], 'dropped']
  ])('with subtasks %j is %s', async (lines, expected) => {
    const folder = tempFolder()
    mkdirSync(join(folder, 'subtasks'))
    writeFileSync(join(folder, 'plan.md'), '# A plan\n')
    lines.forEach((line, index) =>
      writeFileSync(join(folder, 'subtasks', `t${index + 1}-x.md`), `# T\n\n**Status:** ${line}\n`)
    )
    expect((await readTask(folder)).status).toBe(expected)
  })
})

describe('a task that cannot be read well', () => {
  it('is still listed, with what is wrong, when its frontmatter is broken', async () => {
    const task = await readTask(join(fixtures, 'DEMO-103-broken'))
    expect(task).toMatchObject({
      id: 'DEMO-103-broken',
      title: 'A plan with broken frontmatter',
      status: 'unknown',
      format: 'contract'
    })
    expect(task.problems).toHaveLength(1)
    expect(task.problems[0]).toMatch(/^plan\.md: The frontmatter is not valid YAML: /)
    expect(task.subtasks).toMatchObject([
      {
        id: 't1',
        status: 'unknown',
        problems: [
          'The status "almost" is not one of: todo, in-progress, in-review, done, dropped.'
        ]
      },
      {
        id: 't2',
        title: 'T2 Says nothing about where it stands',
        status: 'unknown',
        problems: ['The file has no "**Status:**" line.']
      }
    ])
    expect(task.progress).toEqual({ done: 0, total: 2 })
  })

  it('is still listed when its folder has no plan at all', async () => {
    const task = await readTask(join(fixtures, 'DEMO-105-empty'))
    expect(task).toMatchObject({
      id: 'DEMO-105-empty',
      title: 'DEMO-105-empty',
      status: 'unknown',
      entryFile: undefined,
      problems: ['The folder has no plan.md, spec.md or README.md.']
    })
  })

  it('is still listed when a file is far too large to be a task', async () => {
    const folder = tempFolder()
    mkdirSync(join(folder, 'subtasks'))
    writeFileSync(join(folder, 'plan.md'), '---\nid: big\ntitle: Big\nstatus: todo\n---\n')
    writeFileSync(join(folder, 'subtasks', 't1-huge.md'), 'x'.repeat(1_000_001))
    const task = await readTask(folder)
    expect(task.subtasks).toEqual([
      {
        id: 't1',
        title: 't1-huge.md',
        status: 'unknown',
        file: join('subtasks', 't1-huge.md'),
        prs: [],
        problems: ['The file is larger than 1 MB.']
      }
    ])
    expect(task).toMatchObject({ id: 'big', status: 'todo', problems: [] })
  })

  it('is returned, not thrown, when the folder itself is gone', async () => {
    const task = await readTask(join(fixtures, 'nowhere'))
    expect(task).toMatchObject({ id: 'nowhere', status: 'unknown' })
    expect(task.problems).toEqual(['The folder could not be read (ENOENT).'])
  })
})

describe("this repo's own plan", () => {
  it('reads as a task in the contract format, one subtask per file, with nothing wrong', async () => {
    const task = await readTask(join(repo, 'docs'))
    expect(task).toMatchObject({
      id: 'ide',
      format: 'contract',
      entryFile: 'plan.md',
      problems: []
    })
    expect(task.subtasks.length).toBeGreaterThanOrEqual(12)
    expect(task.subtasks.flatMap((subtask) => subtask.problems)).toEqual([])
    expect(task.subtasks.slice(0, 3).map((subtask) => subtask.id)).toEqual(['m1.1', 'm1.2', 'm1.3'])
    expect(task.progress.total).toBe(task.subtasks.filter((s) => s.status !== 'dropped').length)
  })
})
