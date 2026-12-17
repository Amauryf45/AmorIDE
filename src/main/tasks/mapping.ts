// Tasks read through a mapping: a small description of where a repo keeps its
// tasks and how their fields are written, so any repo can have a board. A
// mapping is checked before use (`checkMapping`), and what it finds is shown
// before a workspace is made with it (`previewMapping`). Read-only.

import { readdir } from 'node:fs/promises'
import { setFlagsFromString } from 'node:v8'
import { basename, isAbsolute, join, normalize, relative, sep } from 'node:path'
import type {
  BoardStatus,
  BoardSubtask,
  BoardTask,
  MappingField,
  MappingPreview,
  TaskMapping
} from '../../shared/types'
import { globToRegExp } from '../glob'
import { firstHeading, splitFrontmatter } from './parse'
import { byName, folderDay, progressOf, readTasks, readText, statusFromSubtasks } from './reader'

/** A walk stops there: a mapping that finds more is not choosing well. */
const MAX_ENTRIES = 5000
const MAX_DEPTH = 8
/** Never walked into. */
const SKIPPED = new Set(['.git', 'node_modules', '.venv', 'dist', 'build', 'out', 'target'])
const STATUSES: BoardStatus[] = ['todo', 'in-progress', 'in-review', 'done', 'dropped']

/**
 * Personal projects: one folder per project, a README.md, and a free-text
 * "Status:" line in it. The text shows on the card as written; the board
 * status is the first rule that matches it.
 */
export const README_PROJECTS: TaskMapping = {
  version: 1,
  root: '.',
  unit: 'folder',
  match: '*',
  entry: ['README.md'],
  fields: {
    title: { from: 'heading' },
    status: { from: 'line', pattern: '^\\s*(?:[-*]\\s+)?\\*\\*Status:?\\*\\*:?\\s*(.+)$' }
  },
  statuses: [
    { match: '\\b(dropped|abandoned|cancell?ed|archived|stopped)\\b', status: 'dropped' },
    {
      match: '\\b(active|ongoing|in progress|started|built|running|live|in use|working|current)\\b',
      status: 'in-progress'
    },
    { match: '\\b(done|finished|shipped|complete|completed|closed)\\b', status: 'done' },
    { match: '\\b(idea|not started|planned|todo|to do|paused|on hold|later)\\b', status: 'todo' }
  ]
}

// --- Checking ---------------------------------------------------------------

function fieldProblems(name: string, field: unknown): string[] {
  if (field === undefined) return []
  if (typeof field !== 'object' || field === null) return [`${name} is not an object.`]
  const { from, key, pattern } = field as Record<string, unknown>
  switch (from) {
    case 'frontmatter':
      return typeof key === 'string' && key ? [] : [`${name}: "frontmatter" needs a "key".`]
    case 'line':
      if (typeof pattern !== 'string' || !pattern) return [`${name}: "line" needs a "pattern".`]
      return regexProblems(`${name}.pattern`, pattern, true)
    case 'heading':
      return []
    case 'name':
      if (pattern === undefined) return []
      if (typeof pattern !== 'string') return [`${name}.pattern is not text.`]
      return regexProblems(`${name}.pattern`, pattern, true)
    default:
      return [`${name}.from must be "frontmatter", "line", "heading" or "name".`]
  }
}

// A mapping's patterns come from Claude or from me, and run in the main process:
// one that backtracks without end would freeze the app. V8's linear-time engine
// (the "l" flag) runs any pattern it accepts in time bounded by the line, and
// refuses at once the few it cannot (back-references, lookarounds).
setFlagsFromString('--enable-experimental-regexp-engine')

/** The longest pattern a mapping may hold, and the longest line one is run on. */
const MAX_PATTERN = 200
const MAX_LINE = 500

/**
 * A mapping's pattern, for the linear engine. That engine has no "i" flag: to
 * ignore case, the text is lowercased and so are the pattern's letters, escapes
 * like \S left as they are.
 */
function safeRegExp(pattern: string, ignoreCase = false): RegExp {
  const source = ignoreCase
    ? pattern.replace(/\\.|[A-Z]/g, (part) => (part.length === 1 ? part.toLowerCase() : part))
    : pattern
  // eslint-disable-next-line no-invalid-regexp -- "l" is V8's linear engine, enabled above
  return new RegExp(source, 'l')
}

function regexProblems(
  name: string,
  pattern: string,
  needsGroup: boolean,
  ignoreCase = false
): string[] {
  if (pattern.length > MAX_PATTERN) return [`${name} is longer than ${MAX_PATTERN} characters.`]
  try {
    const regex = safeRegExp(pattern, ignoreCase)
    // A group is the value; a pattern without one cannot give it.
    if (needsGroup && new RegExp(`${regex.source}|`).exec('')!.length < 2)
      return [`${name} has no group in parentheses: the group is the value.`]
    return []
  } catch (error) {
    return /linear time/.test(String(error))
      ? [`${name} uses a back-reference or a lookaround, which the app does not run.`]
      : [`${name} is not a valid regular expression.`]
  }
}

/** A relative path that stays inside the folder. */
function staysInside(path: string): boolean {
  if (isAbsolute(path)) return false
  const clean = normalize(path)
  return clean !== '..' && !clean.startsWith(`..${sep}`)
}

/** The mapping, when it can be used; otherwise what is wrong with it, in plain words. */
export function checkMapping(value: unknown): { mapping?: TaskMapping; errors: string[] } {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return { errors: ['The mapping is not a JSON object.'] }
  const given = value as Record<string, unknown>
  const errors: string[] = []
  if (given.version !== 1) errors.push('"version" must be 1.')
  if (typeof given.root !== 'string' || !given.root) errors.push('"root" is missing.')
  else if (!staysInside(given.root)) errors.push('"root" must stay inside the workspace folder.')
  if (given.unit !== 'folder' && given.unit !== 'file')
    errors.push('"unit" must be "folder" or "file".')
  if (typeof given.match !== 'string' || !given.match) errors.push('"match" is missing.')
  else if (!staysInside(given.match)) errors.push('"match" must stay inside "root".')
  if (given.entry !== undefined) {
    if (!Array.isArray(given.entry) || !given.entry.every((e) => typeof e === 'string' && e))
      errors.push('"entry" must be a list of file names.')
    else if (!given.entry.every((e: string) => staysInside(e)))
      errors.push('"entry" files must stay inside the task folder.')
  }
  if (given.subtasks !== undefined) {
    if (typeof given.subtasks !== 'string' || !given.subtasks)
      errors.push('"subtasks" must be a glob.')
    else if (!staysInside(given.subtasks))
      errors.push('"subtasks" must stay inside the task folder.')
  }
  if (given.unit === 'file' && (given.entry !== undefined || given.subtasks !== undefined))
    errors.push('A task that is one file has no "entry" or "subtasks".')
  for (const group of ['fields', 'subtaskFields'] as const) {
    const fields = given[group]
    if (fields === undefined) {
      if (group === 'fields') errors.push('"fields" is missing (it can be {}).')
      continue
    }
    if (typeof fields !== 'object' || fields === null) {
      errors.push(`"${group}" is not an object.`)
      continue
    }
    for (const [name, field] of Object.entries(fields)) {
      if (!['id', 'title', 'status'].includes(name))
        errors.push(`"${group}.${name}" is not a field: only id, title and status are.`)
      else errors.push(...fieldProblems(`"${group}.${name}"`, field))
    }
  }
  if (!Array.isArray(given.statuses)) errors.push('"statuses" must be a list (it can be empty).')
  else
    given.statuses.forEach((rule: unknown, index) => {
      const { match, status } = (rule ?? {}) as Record<string, unknown>
      if (typeof match !== 'string' || !match) errors.push(`"statuses[${index}].match" is missing.`)
      else errors.push(...regexProblems(`"statuses[${index}].match"`, match, false, true))
      if (!STATUSES.includes(status as BoardStatus))
        errors.push(`"statuses[${index}].status" must be one of ${STATUSES.join(', ')}.`)
    })
  const extra = Object.keys(given).filter(
    (key) =>
      ![
        'version',
        'root',
        'unit',
        'match',
        'entry',
        'subtasks',
        'fields',
        'subtaskFields',
        'statuses'
      ].includes(key)
  )
  if (extra.length > 0) errors.push(`Unknown keys: ${extra.join(', ')}.`)
  return errors.length > 0 ? { errors } : { mapping: given as unknown as TaskMapping, errors }
}

// --- Reading ----------------------------------------------------------------

/** The paths under a folder, relative to it, of the folders or the files. */
async function walk(root: string, kind: 'folder' | 'file'): Promise<string[]> {
  const found: string[] = []
  const queue: { dir: string; depth: number }[] = [{ dir: '', depth: 0 }]
  let seen = 0
  while (queue.length > 0) {
    const { dir, depth } = queue.shift()!
    const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (++seen > MAX_ENTRIES) return found
      if (entry.name.startsWith('.') || SKIPPED.has(entry.name)) continue
      const path = dir ? `${dir}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (kind === 'folder') found.push(path)
        if (depth < MAX_DEPTH) queue.push({ dir: path, depth: depth + 1 })
      } else if (entry.isFile() && kind === 'file') found.push(path)
    }
  }
  return found
}

interface ReadFields {
  id?: string
  title?: string
  status?: string
}

/** The fields of one file, as the mapping says they are written. */
function readFields(
  content: string,
  name: string,
  fields: TaskMapping['fields']
): { values: ReadFields; problems: string[] } {
  const front = splitFrontmatter(content)
  const problems = front?.problem ? [front.problem] : []
  const body = front?.body ?? content
  const one = (field: MappingField | undefined): string | undefined => {
    if (!field) return undefined
    switch (field.from) {
      case 'frontmatter': {
        const value = front?.data[field.key]
        return value === undefined || value === null ? undefined : String(value).trim()
      }
      case 'line': {
        // Line by line, each cut to MAX_LINE: a pattern's time stays bounded.
        const pattern = safeRegExp(field.pattern)
        for (const line of body.split('\n')) {
          const found = pattern.exec(line.slice(0, MAX_LINE))
          if (found) return found[1]?.trim()
        }
        return undefined
      }
      case 'heading':
        return firstHeading(body)
      case 'name': {
        if (!field.pattern) return name
        return safeRegExp(field.pattern).exec(name.slice(0, MAX_LINE))?.[1]
      }
    }
  }
  return {
    values: { id: one(fields.id), title: one(fields.title), status: one(fields.status) },
    problems
  }
}

/** A written status as a board status, by the mapping's rules; a board status as itself. */
function statusOf(text: string | undefined, mapping: TaskMapping): BoardStatus | undefined {
  if (text === undefined) return undefined
  const cut = text.slice(0, MAX_LINE).toLowerCase()
  const rule = mapping.statuses.find((candidate) => safeRegExp(candidate.match, true).test(cut))
  if (rule) return rule.status
  const plain = text.toLowerCase().replace(/[\s_]+/g, '-')
  return STATUSES.includes(plain as BoardStatus) ? (plain as BoardStatus) : 'unknown'
}

const withoutMd = (fileName: string): string => fileName.replace(/\.md$/i, '')

async function readStep(folder: string, file: string, mapping: TaskMapping): Promise<BoardSubtask> {
  const name = withoutMd(basename(file))
  const { content, problem } = await readText(join(folder, file))
  if (content === undefined)
    return { id: name, title: name, status: 'unknown', file, prs: [], problems: [problem!] }
  const { values, problems } = readFields(content, name, mapping.subtaskFields ?? mapping.fields)
  const status = statusOf(values.status, mapping)
  if (values.status === undefined && (mapping.subtaskFields ?? mapping.fields).status)
    problems.push('No status found.')
  return {
    id: values.id ?? name,
    title: values.title ?? name,
    status: status ?? 'unknown',
    file,
    prs: [],
    problems
  }
}

async function readFolderTask(folder: string, mapping: TaskMapping): Promise<BoardTask> {
  const name = basename(folder)
  const steps = mapping.subtasks
    ? (await walk(folder, 'file'))
        .filter((path) => globToRegExp(mapping.subtasks!).test(path))
        .filter((path) => !(mapping.entry ?? []).includes(path))
        .sort(byName)
    : []
  const subtasks = await Promise.all(steps.map((file) => readStep(folder, file, mapping)))
  const names = await readdir(folder).catch(() => [] as string[])
  const entryFile = (mapping.entry ?? []).find((candidate) => names.includes(candidate))
  const problems: string[] = []
  let values: ReadFields = {}
  if (entryFile) {
    const { content, problem } = await readText(join(folder, entryFile))
    if (content === undefined) problems.push(`${entryFile}: ${problem}`)
    else {
      const read = readFields(content, name, mapping.fields)
      values = read.values
      problems.push(...read.problems.map((entry) => `${entryFile}: ${entry}`))
    }
  }
  const status = statusOf(values.status, mapping)
  return {
    id: values.id ?? name,
    title: values.title ?? name,
    // With no status of its own, a task follows its steps.
    status: status ?? statusFromSubtasks(subtasks),
    statusText: values.status,
    format: 'mapped',
    folder,
    entryFile,
    created: await folderDay(folder),
    jira: [],
    prs: [],
    subtasks,
    progress: progressOf(subtasks),
    problems
  }
}

/**
 * A task that is one file. Its "folder" is the file itself, so tasks that
 * share a folder stay apart, and its entry file is "." (the file).
 */
async function readFileTask(root: string, file: string, mapping: TaskMapping): Promise<BoardTask> {
  const path = join(root, file)
  const name = withoutMd(basename(file))
  const { content, problem } = await readText(path)
  const read = content === undefined ? undefined : readFields(content, name, mapping.fields)
  const values = read?.values ?? {}
  const problems = read ? [...read.problems] : [problem!]
  if (read && values.status === undefined && mapping.fields.status)
    problems.push('No status found.')
  return {
    id: values.id ?? name,
    title: values.title ?? name,
    status: statusOf(values.status, mapping) ?? 'unknown',
    statusText: values.status,
    format: 'mapped',
    folder: path,
    entryFile: '.',
    created: await folderDay(path),
    jira: [],
    prs: [],
    subtasks: [],
    progress: { done: 0, total: 0 },
    problems
  }
}

/** Every task a mapping finds under the workspace folder. Throws when its root cannot be read. */
export async function readMapped(workspaceDir: string, mapping: TaskMapping): Promise<BoardTask[]> {
  const root = join(workspaceDir, mapping.root)
  if (relative(workspaceDir, root).startsWith('..'))
    throw new Error('The mapping leads outside the workspace folder.')
  try {
    await readdir(root)
  } catch (error) {
    throw new Error(
      `The tasks folder of the mapping could not be read (${(error as NodeJS.ErrnoException).code}): ${root}`,
      { cause: error }
    )
  }
  const pattern = globToRegExp(mapping.match)
  const paths = (await walk(root, mapping.unit)).filter((path) => pattern.test(path)).sort(byName)
  const tasks = await Promise.all(
    paths.map((path) =>
      mapping.unit === 'folder'
        ? readFolderTask(join(root, path), mapping)
        : readFileTask(root, path, mapping)
    )
  )
  const seen = new Map<string, number>()
  for (const task of tasks) seen.set(task.id, (seen.get(task.id) ?? 0) + 1)
  for (const task of tasks)
    if ((seen.get(task.id) ?? 0) > 1)
      task.problems.push(`Another task has the same id, ${task.id}.`)
  return tasks
}

/**
 * What a way of reading tasks finds in a folder, or why it cannot be used, to
 * show before it is kept: the task contract, the personal projects' READMEs,
 * or a mapping.
 */
export async function previewMapping(
  workspaceDir: string,
  value: unknown
): Promise<MappingPreview> {
  let read: () => Promise<BoardTask[]>
  if (value === 'contract') read = () => readTasks(workspaceDir)
  else if (value === 'projects') read = () => readMapped(workspaceDir, README_PROJECTS)
  else {
    const { mapping, errors } = checkMapping(value)
    if (!mapping) return { errors, tasks: [], counts: {} }
    read = () => readMapped(workspaceDir, mapping)
  }
  try {
    const tasks = await read()
    const counts: MappingPreview['counts'] = {}
    for (const task of tasks) counts[task.status] = (counts[task.status] ?? 0) + 1
    const found = tasks.length === 0 ? ['No task is found in this folder this way.'] : []
    return {
      errors: found,
      tasks: tasks.map((task) => ({
        id: task.id,
        title: task.title,
        status: task.status,
        steps: task.subtasks.length,
        problems: task.problems.length + task.subtasks.filter((s) => s.problems.length > 0).length
      })),
      counts
    }
  } catch (error) {
    return { errors: [(error as Error).message], tasks: [], counts: {} }
  }
}
