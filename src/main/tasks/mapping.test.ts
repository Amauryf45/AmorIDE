import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { TaskMapping } from '../../shared/types'
import { README_PROJECTS, checkMapping, previewMapping, readMapped } from './mapping'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A folder holding the given files, by relative path. */
function folder(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'amoride-mapping-'))
  made.push(root)
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}

/** Phases as folders, each step a file with a blockquote header, in TODO/ or DONE/. */
const PHASES: TaskMapping = {
  version: 1,
  root: 'docs/tasks',
  unit: 'folder',
  match: 'phase-*',
  entry: ['PHASE.md'],
  subtasks: '**/T*.md',
  fields: { title: { from: 'heading' } },
  subtaskFields: {
    id: { from: 'name', pattern: '^(T\\d+)' },
    title: { from: 'heading' },
    status: { from: 'line', pattern: '^>\\s*Status:\\s*(\\S+)' }
  },
  statuses: [
    { match: '^done$', status: 'done' },
    { match: '^todo$', status: 'todo' }
  ]
}

const phases = (): string =>
  folder({
    'docs/tasks/_TEMPLATE.md': '# Template\n',
    'docs/tasks/phase-1-base/PHASE.md': '# Phase 1: the base\n',
    'docs/tasks/phase-1-base/DONE/T001-setup.md': '# T001: Setup\n\n> Status: DONE\n',
    'docs/tasks/phase-1-base/TODO/T002-login.md': '# T002: Login\n\n> Status: TODO\n',
    'docs/tasks/phase-2-more/PHASE.md': '# Phase 2: more\n',
    'docs/tasks/phase-2-more/TODO/T003-sync.md': '# T003: Sync\n\n> Status: TODO\n'
  })

describe('reading tasks through a mapping', () => {
  it('reads folders as tasks and their files as steps, wherever they sit', async () => {
    const tasks = await readMapped(phases(), PHASES)
    expect(tasks.map((t) => [t.id, t.title, t.status, t.progress])).toEqual([
      ['phase-1-base', 'Phase 1: the base', 'in-progress', { done: 1, total: 2 }],
      ['phase-2-more', 'Phase 2: more', 'todo', { done: 0, total: 1 }]
    ])
    expect(tasks[0].subtasks.map((s) => [s.id, s.title, s.status, s.file])).toEqual([
      ['T001', 'T001: Setup', 'done', 'DONE/T001-setup.md'],
      ['T002', 'T002: Login', 'todo', 'TODO/T002-login.md']
    ])
    expect(tasks[0].format).toBe('mapped')
  })

  it('reads one file as one task, each apart from the others in its folder', async () => {
    const root = phases()
    const tasks = await readMapped(root, {
      ...PHASES,
      unit: 'file',
      match: '**/T*.md',
      entry: undefined,
      subtasks: undefined,
      fields: PHASES.subtaskFields!,
      subtaskFields: undefined
    })
    expect(tasks.map((t) => `${t.id}:${t.status}`)).toEqual(['T001:done', 'T002:todo', 'T003:todo'])
    expect(tasks[0].folder).toBe(join(root, 'docs/tasks/phase-1-base/DONE/T001-setup.md'))
    expect(tasks[0].entryFile).toBe('.')
  })

  it('takes frontmatter fields, and a board status written as is', async () => {
    const root = folder({
      'work/a/plan.md': '---\nid: A-1\ntitle: First\nstate: in review\n---\n# Ignored\n'
    })
    const [task] = await readMapped(root, {
      version: 1,
      root: 'work',
      unit: 'folder',
      match: '*',
      entry: ['plan.md'],
      fields: {
        id: { from: 'frontmatter', key: 'id' },
        title: { from: 'frontmatter', key: 'title' },
        status: { from: 'frontmatter', key: 'state' }
      },
      statuses: []
    })
    expect([task.id, task.title, task.status, task.statusText]).toEqual([
      'A-1',
      'First',
      'in-review',
      'in review'
    ])
  })

  it('reads personal projects: a README each, its free-text status kept as written', async () => {
    const root = folder({
      'app/README.md': '# A small app\n\n**Status:** First version built, in use daily.\n',
      'trip/README.md': '# Trip\n\n- **Status:** Done in May.\n',
      'idea/README.md': '# Idea\n\n**Status:** just an idea for later\n',
      'notes/README.md': '# Notes\n\nNo status here.\n'
    })
    const tasks = await readMapped(root, README_PROJECTS)
    expect(tasks.map((t) => [t.id, t.title, t.status, t.statusText])).toEqual([
      ['app', 'A small app', 'in-progress', 'First version built, in use daily.'],
      ['idea', 'Idea', 'todo', 'just an idea for later'],
      ['notes', 'Notes', 'unknown', undefined],
      ['trip', 'Trip', 'done', 'Done in May.']
    ])
  })

  it('says when its root cannot be read', async () => {
    await expect(readMapped(folder({}), PHASES)).rejects.toThrow('could not be read')
  })
})

describe('checking a mapping', () => {
  it('takes a good one', () => {
    expect(checkMapping(PHASES)).toEqual({ mapping: PHASES, errors: [] })
    expect(checkMapping(README_PROJECTS).errors).toEqual([])
  })

  it('says what is wrong, in plain words', () => {
    expect(checkMapping('nope').errors).toEqual(['The mapping is not a JSON object.'])
    const { errors } = checkMapping({
      version: 2,
      root: '../elsewhere',
      unit: 'file',
      match: '*.md',
      entry: ['plan.md'],
      fields: { status: { from: 'line', pattern: 'Status: \\S+' }, owner: { from: 'heading' } },
      statuses: [{ match: '(', status: 'finished' }],
      extra: true
    })
    expect(errors).toEqual([
      '"version" must be 1.',
      '"root" must stay inside the workspace folder.',
      'A task that is one file has no "entry" or "subtasks".',
      '"fields.status".pattern has no group in parentheses: the group is the value.',
      '"fields.owner" is not a field: only id, title and status are.',
      '"statuses[0].match" is not a valid regular expression.',
      '"statuses[0].status" must be one of todo, in-progress, in-review, done, dropped.',
      'Unknown keys: extra.'
    ])
  })

  it('refuses what the linear engine cannot run, and a pattern too long', () => {
    const problems = (pattern: string): string[] =>
      checkMapping({ ...PHASES, statuses: [{ match: pattern, status: 'done' }] }).errors
    expect(problems('^(\\w+) \\1$')).toEqual([
      '"statuses[0].match" uses a back-reference or a lookaround, which the app does not run.'
    ])
    expect(problems('x'.repeat(201))).toEqual([
      '"statuses[0].match" is longer than 200 characters.'
    ])
    expect(problems('^(a+)+$')).toEqual([])
  })
})

describe("running a mapping's patterns", () => {
  it('ends at once on a pattern that would backtrack without end', async () => {
    const root = folder({ 'notes/a.md': `> Status: ${'a'.repeat(400)}!\n` })
    const mapping: TaskMapping = {
      version: 1,
      root: 'notes',
      unit: 'file',
      match: '*.md',
      fields: { status: { from: 'line', pattern: '^> Status: ((?:a+)+.)$' } },
      statuses: [{ match: '^(a|aa)+$', status: 'done' }]
    }
    const started = performance.now()
    const tasks = await readMapped(root, mapping)
    expect(performance.now() - started).toBeLessThan(500)
    expect(tasks[0].status).toBe('unknown')
  })

  it('ignores case in status rules, escapes kept', async () => {
    const root = folder({ 'notes/a.md': '> Status: Done Now\n' })
    const mapping: TaskMapping = {
      version: 1,
      root: 'notes',
      unit: 'file',
      match: '*.md',
      fields: { status: { from: 'line', pattern: '^> Status: (.+)$' } },
      statuses: [{ match: '^DONE\\sNOW$', status: 'done' }]
    }
    expect((await readMapped(root, mapping))[0].status).toBe('done')
  })
})

describe('previewing a mapping', () => {
  it('also previews the personal projects and the task contract', async () => {
    const root = folder({
      'app/README.md': '# App\n\n**Status:** Active.\n',
      'T-1/plan.md': '---\nid: T-1\ntitle: One\nstatus: done\n---\n'
    })
    expect((await previewMapping(root, 'projects')).counts).toEqual({
      'in-progress': 1,
      unknown: 1
    })
    expect((await previewMapping(root, 'contract')).tasks.map((t) => [t.id, t.status])).toEqual([
      ['app', 'unknown'],
      ['T-1', 'done']
    ])
  })

  it('counts what it finds', async () => {
    const preview = await previewMapping(phases(), PHASES)
    expect(preview.errors).toEqual([])
    expect(preview.counts).toEqual({ 'in-progress': 1, todo: 1 })
    expect(preview.tasks[0]).toEqual({
      id: 'phase-1-base',
      title: 'Phase 1: the base',
      status: 'in-progress',
      steps: 2,
      problems: 0
    })
  })

  it('says when it finds nothing, or cannot be used', async () => {
    expect((await previewMapping(phases(), { ...PHASES, match: 'nothing-*' })).errors).toEqual([
      'No task is found in this folder this way.'
    ])
    expect((await previewMapping(phases(), { ...PHASES, unit: 'x' })).errors).toEqual([
      '"unit" must be "folder" or "file".'
    ])
  })
})
