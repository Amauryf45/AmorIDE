import { cpSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import type { TaskBoard } from '../shared/types'
import { PERSONAL, Store, WORK } from './store'
import { TaskService } from './task-service'

const fixtures = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'tests',
  'fixtures',
  'tasks'
)

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

/** A copy of the made-up tasks in a folder of its own, so a test can change them. */
function tasksCopy(): string {
  const folder = mkdtempSync(join(tmpdir(), 'amoride-board-'))
  cleanups.push(() => rmSync(folder, { recursive: true, force: true }))
  const tasks = join(folder, 'tasks')
  cpSync(fixtures, tasks, { recursive: true })
  return tasks
}

function setup(
  store = new Store(':memory:'),
  workspaceId = WORK.id
): {
  store: Store
  service: TaskService
  told: TaskBoard[]
  until: (what: string, test: () => boolean) => Promise<number>
} {
  const told: TaskBoard[] = []
  const service = new TaskService({
    store,
    workspaceId,
    onChange: (board) => told.push(board),
    quietMs: 20
  })
  cleanups.push(() => service.close())
  return {
    store,
    service,
    told,
    until: async (what, test) => {
      const started = Date.now()
      while (!test()) {
        if (Date.now() - started > 4000) throw new Error(`Waited too long for: ${what}`)
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      return Date.now() - started
    }
  }
}

const titles = (board: TaskBoard): string[] => board.tasks.map((task) => task.title)

describe('the tasks folder of a workspace', () => {
  it('is not set at first, and the board is then empty', async () => {
    const { service } = setup()
    expect(await service.board()).toEqual({ dir: null, tasks: [] })
  })

  it('is remembered, and its tasks are read', async () => {
    const dir = tasksCopy()
    const store = new Store(':memory:')
    const board = await setup(store).service.setDir(dir)
    expect(board.dir).toBe(dir)
    expect(board.tasks.map((task) => task.id)).toEqual([
      'DEMO-101',
      'DEMO-102-legacy',
      'DEMO-103-broken',
      'DEMO-104-spec-only',
      'DEMO-105-empty'
    ])
    // A second service on the same store, as after a restart, reads the same folder.
    expect((await setup(store).service.board()).tasks).toHaveLength(5)
  })

  it('is separate for each workspace', async () => {
    const dir = tasksCopy()
    const store = new Store(':memory:')
    const work = setup(store, WORK.id)
    const personal = setup(store, PERSONAL.id)
    await work.service.setDir(dir)

    expect((await work.service.board()).tasks).toHaveLength(5)
    expect(await personal.service.board()).toEqual({ dir: null, tasks: [] })
    // A change in the folder of one workspace says nothing to the other.
    writeFileSync(join(dir, 'DEMO-104-spec-only', 'spec.md'), '# Changed\n')
    await work.until('the change', () => work.told.length > 1)
    expect(personal.told).toEqual([])
  })

  it('must be a full path', async () => {
    const { service } = setup()
    await expect(service.setDir('notes/tasks')).rejects.toThrow('full path')
  })

  it('can be unset', async () => {
    const { service } = setup()
    await service.setDir(tasksCopy())
    expect(await service.setDir(null)).toEqual({ dir: null, tasks: [] })
  })

  it('gives the reason, not an error, when it does not exist', async () => {
    const { service } = setup()
    const board = await service.setDir('/nowhere/at/all')
    expect(board).toMatchObject({ dir: '/nowhere/at/all', tasks: [] })
    expect(board.error).toContain('The tasks folder does not exist')
  })
})

describe('a change on disk (K4)', () => {
  it('reaches the window in well under two seconds, without being asked for', async () => {
    const dir = tasksCopy()
    const { service, told, until } = setup()
    await service.setDir(dir)
    const before = told.length

    writeFileSync(
      join(dir, 'DEMO-101-contract', 'subtasks', 't1.2-toggle.md'),
      '---\nid: t1.2\ntitle: Toggle in the settings\nstatus: done\n---\n'
    )
    const took = await until('the change', () => told.length > before)
    expect(took).toBeLessThan(2000)
    expect(told.at(-1)?.tasks[0].progress).toEqual({ done: 2, total: 3 })
  })

  it('covers a new task folder and a removed one', async () => {
    const dir = tasksCopy()
    const { service, told, until } = setup()
    await service.setDir(dir)

    cpSync(join(dir, 'DEMO-104-spec-only'), join(dir, 'DEMO-106-new'), { recursive: true })
    await until('the new task', () => told.at(-1)?.tasks.length === 6)

    rmSync(join(dir, 'DEMO-106-new'), { recursive: true, force: true })
    await until('the removal', () => told.at(-1)?.tasks.length === 5)
  })

  it('tells the window once for a burst of changes, and not at all when nothing changed', async () => {
    const dir = tasksCopy()
    const { service, told, until } = setup()
    await service.setDir(dir)
    const before = told.length

    const file = join(dir, 'DEMO-102-legacy', 'subtasks', 't2.1-index.md')
    for (const box of ['[x]', '[ ]', '[x]'])
      writeFileSync(file, `# T2.1 Add an index\n\n**Status:** ${box} done\n`)
    await until('the change', () => told.length > before)
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(told.length).toBe(before + 1)

    // The same bytes again: the folder changed, the board did not.
    writeFileSync(file, '# T2.1 Add an index\n\n**Status:** [x] done\n')
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(told.length).toBe(before + 1)
  })

  it('says so when the folder itself goes away, and recovers when it is back', async () => {
    const dir = tasksCopy()
    const { service, told, until } = setup()
    await service.setDir(dir)

    renameSync(dir, `${dir}-moved`)
    await until('the folder to be missed', () => told.at(-1)?.error !== undefined)
    expect(told.at(-1)).toMatchObject({ dir, tasks: [] })

    renameSync(`${dir}-moved`, dir)
    // Nothing watches a folder that is not there: the board is read again when asked.
    expect(titles(await service.board())).toHaveLength(5)
  })

  it('stops once the service is closed', async () => {
    const dir = tasksCopy()
    const { service, told } = setup()
    await service.setDir(dir)
    const before = told.length
    service.close()
    writeFileSync(join(dir, 'DEMO-104-spec-only', 'spec.md'), '# Changed\n')
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(told.length).toBe(before)
  })
})

describe('the text of a task file', () => {
  it('is given without its frontmatter, for the plan and for a subtask', async () => {
    const dir = tasksCopy()
    const { service } = setup()
    await service.setDir(dir)
    const folder = join(dir, 'DEMO-101-contract')
    expect(await service.readFile(folder, 'plan.md')).toBe(
      '\n# Plan: dark mode\n\nMade-up task for tests.\n'
    )
    expect(await service.readFile(folder, join('subtasks', 't1.1-tokens.md'))).toBe(
      '\n# Colour tokens\n'
    )
    // The spec beside the plan can be read too.
    expect(await service.readFile(folder, 'spec.md')).toContain('# Spec: the night theme')
  })

  it('is given whole when the file has no frontmatter', async () => {
    const dir = tasksCopy()
    const { service } = setup()
    await service.setDir(dir)
    expect(await service.readFile(join(dir, 'DEMO-104-spec-only'), 'spec.md')).toContain(
      '# DEMO-104: An idea not planned yet'
    )
  })

  it('is refused for anything that is not a file of a task on the board', async () => {
    const dir = tasksCopy()
    const { service } = setup()
    await service.setDir(dir)
    const folder = join(dir, 'DEMO-101-contract')
    const refusal = 'This file is not part of a task on the board.'
    // Not Markdown, so never read as a subtask.
    await expect(service.readFile(folder, join('subtasks', 'notes.txt'))).rejects.toThrow(refusal)
    await expect(service.readFile(folder, join('..', 'loose-note.md'))).rejects.toThrow(refusal)
    await expect(service.readFile(dir, 'loose-note.md')).rejects.toThrow(refusal)
    await expect(service.readFile('/etc', 'hosts')).rejects.toThrow(refusal)
    await expect(service.readFile(join(dir, '.hidden'), 'plan.md')).rejects.toThrow(refusal)
  })
})

describe('a board read through a mapping (M3)', () => {
  it('follows the mapping of its workspace, and a one-file task opens as itself', async () => {
    const tasks = tasksCopy()
    const { store, service } = setup()
    store.setTasksDir(WORK.id, tasks)
    store.setMapping(WORK.id, {
      version: 1,
      root: '.',
      unit: 'file',
      match: '*/plan.md',
      fields: { title: { from: 'frontmatter', key: 'title' } },
      statuses: []
    })
    const board = await service.board()
    expect(board.tasks.length).toBeGreaterThan(0)
    expect(board.tasks.every((task) => task.format === 'mapped' && task.entryFile === '.')).toBe(
      true
    )
    const first = board.tasks[0]
    expect(await service.readFile(first.folder, '.')).not.toContain('---\ntitle')

    // Back to the task contract.
    store.setMapping(WORK.id, 'contract')
    expect((await service.board()).tasks.every((task) => task.format !== 'mapped')).toBe(true)
  })
})
