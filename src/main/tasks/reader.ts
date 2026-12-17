// Reads tasks from a folder of the workspace. Read-only: nothing here writes.
//
// A task is a folder. Its entry file is plan.md (spec.md or README.md when
// there is none), and its subtasks are the Markdown files under subtasks/.
// A folder that cannot be read well is still returned, with what is wrong.

import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { BoardStatus, BoardSubtask, BoardTask } from '../../shared/types'
import { idFromFileName, parseTaskFile } from './parse'

const ENTRY_FILES = ['plan.md', 'spec.md', 'README.md']
/** A task file is prose. Anything larger is something else, and is not loaded. */
const MAX_FILE_BYTES = 1_000_000

/** Orders t1.2 before t1.10. */
export const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare

export async function readText(path: string): Promise<{ content?: string; problem?: string }> {
  try {
    const info = await stat(path)
    if (info.size > MAX_FILE_BYTES) return { problem: 'The file is larger than 1 MB.' }
    return { content: await readFile(path, 'utf8') }
  } catch (error) {
    return { problem: `The file could not be read (${(error as NodeJS.ErrnoException).code}).` }
  }
}

async function readSubtask(folder: string, fileName: string): Promise<BoardSubtask> {
  const file = join('subtasks', fileName)
  const fallbackId = idFromFileName(fileName) ?? fileName.replace(/\.md$/i, '')
  const { content, problem } = await readText(join(folder, file))
  if (content === undefined) {
    return {
      id: fallbackId,
      title: fileName,
      status: 'unknown',
      file,
      prs: [],
      problems: [problem ?? 'The file could not be read.']
    }
  }
  const parsed = parseTaskFile(content)
  const problems = [...parsed.problems]
  if (parsed.status === undefined && parsed.format === 'legacy') {
    problems.push('The file has no "**Status:**" line.')
  }
  return {
    id: parsed.id ?? fallbackId,
    title: parsed.title ?? fileName,
    status: parsed.status ?? 'unknown',
    file,
    prs: parsed.prs,
    problems
  }
}

/** Done over total. A dropped subtask is not work left to do, so it is not counted. */
export function progressOf(subtasks: BoardSubtask[]): BoardTask['progress'] {
  const counted = subtasks.filter((subtask) => subtask.status !== 'dropped')
  return {
    done: counted.filter((subtask) => subtask.status === 'done').length,
    total: counted.length
  }
}

/** The status of a task whose own file gives none, from where its subtasks stand. */
export function statusFromSubtasks(subtasks: BoardSubtask[]): BoardStatus {
  if (subtasks.length === 0) return 'unknown'
  const counted = subtasks.filter((subtask) => subtask.status !== 'dropped')
  if (counted.length === 0) return 'dropped'
  // Nothing is known about any of them: nothing can be said about the task either.
  if (counted.every((subtask) => subtask.status === 'unknown')) return 'unknown'
  if (counted.every((subtask) => subtask.status === 'done')) return 'done'
  const started = counted.some((subtask) =>
    (['done', 'in-progress', 'in-review'] as BoardStatus[]).includes(subtask.status)
  )
  return started ? 'in-progress' : 'todo'
}

/** Reads one task folder. Never throws for what is inside it. */
/** The local day a folder was made, as YYYY-MM-DD: when the file does not say when the task was opened. */
export async function folderDay(folder: string): Promise<string | undefined> {
  try {
    const made = (await stat(folder)).birthtime
    if (Number.isNaN(made.getTime()) || made.getTime() === 0) return undefined
    const pad = (n: number): string => String(n).padStart(2, '0')
    return `${made.getFullYear()}-${pad(made.getMonth() + 1)}-${pad(made.getDate())}`
  } catch {
    return undefined
  }
}

export async function readTask(folder: string): Promise<BoardTask> {
  const name = basename(folder)
  const problems: string[] = []

  let names: string[] = []
  try {
    names = await readdir(folder)
  } catch (error) {
    problems.push(`The folder could not be read (${(error as NodeJS.ErrnoException).code}).`)
  }

  let subtaskFiles: string[] = []
  if (names.includes('subtasks')) {
    try {
      const entries = await readdir(join(folder, 'subtasks'), { withFileTypes: true })
      subtaskFiles = entries
        .filter((entry) => entry.isFile() && /\.md$/i.test(entry.name))
        .map((entry) => entry.name)
        .sort(byName)
    } catch (error) {
      problems.push(
        `The subtasks folder could not be read (${(error as NodeJS.ErrnoException).code}).`
      )
    }
  }
  const subtasks = await Promise.all(subtaskFiles.map((fileName) => readSubtask(folder, fileName)))

  const entryFile = ENTRY_FILES.find((candidate) => names.includes(candidate))
  const base = {
    folder,
    entryFile,
    // A planned task keeps its spec beside the plan: it can be shown too.
    specFile: entryFile !== 'spec.md' && names.includes('spec.md') ? 'spec.md' : undefined,
    subtasks,
    progress: progressOf(subtasks)
  }
  if (!entryFile) {
    if (problems.length === 0) problems.push('The folder has no plan.md, spec.md or README.md.')
    return {
      ...base,
      id: name,
      title: name,
      status: statusFromSubtasks(subtasks),
      format: 'legacy',
      jira: [],
      prs: [],
      problems
    }
  }

  const { content, problem } = await readText(join(folder, entryFile))
  if (content === undefined) {
    return {
      ...base,
      id: name,
      title: name,
      status: 'unknown',
      format: 'legacy',
      jira: [],
      prs: [],
      problems: [...problems, `${entryFile}: ${problem}`]
    }
  }

  const parsed = parseTaskFile(content)
  problems.push(...parsed.problems.map((entry) => `${entryFile}: ${entry}`))
  return {
    ...base,
    id: parsed.id ?? name,
    title: parsed.title ?? name,
    // The older format has no status on the task itself: it follows the subtasks.
    status: parsed.status ?? statusFromSubtasks(subtasks),
    format: parsed.format,
    created: parsed.created ?? (await folderDay(folder)),
    updated: parsed.updated,
    jira: parsed.jira,
    prs: parsed.prs,
    problems
  }
}

/**
 * Every task under a folder: one per direct subfolder, in name order. Hidden
 * folders and loose files are skipped. Throws only when the folder itself
 * cannot be listed.
 */
export async function readTasks(root: string): Promise<BoardTask[]> {
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    throw new Error(
      code === 'ENOENT'
        ? `The tasks folder does not exist: ${root}`
        : `The tasks folder could not be read (${code}): ${root}`,
      { cause: error }
    )
  }
  const folders = entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort(byName)
  const tasks = await Promise.all(folders.map((name) => readTask(join(root, name))))
  // Threads are linked to a task by its id: two tasks with one id cannot be told apart.
  const seen = new Map<string, number>()
  for (const task of tasks) seen.set(task.id, (seen.get(task.id) ?? 0) + 1)
  for (const task of tasks) {
    if ((seen.get(task.id) ?? 0) > 1)
      task.problems.push(`Another task has the same id, ${task.id}.`)
  }
  return tasks
}
