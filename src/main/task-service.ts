// The task board of a workspace: which folder its tasks are in, what was read
// from it, and a watch on that folder so the window hears about changes.
//
// Read-only on the task files. The only thing written is the folder's path, in
// the store.

import { watch, type FSWatcher } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import type { TaskBoard } from '../shared/types'
import type { Store } from './store'
import { splitFrontmatter } from './tasks/parse'
import { README_PROJECTS, readMapped } from './tasks/mapping'
import { readTasks } from './tasks/reader'

export interface TaskServiceOptions {
  store: Store
  workspaceId: string
  /** Told each time what is on disk no longer matches what the window was last given. */
  onChange: (board: TaskBoard) => void
  /** How long the folder must be quiet before it is read again, in milliseconds. */
  quietMs?: number
}

export class TaskService {
  private readonly store: Store
  private readonly workspaceId: string
  private readonly onChange: (board: TaskBoard) => void
  private readonly quietMs: number
  private current: TaskBoard = { dir: null, tasks: [] }
  private watcher: FSWatcher | undefined
  private watched: string | undefined
  private pending: ReturnType<typeof setTimeout> | undefined
  /** One read at a time: a change during a read asks for one more read after it. */
  private reading: Promise<void> | undefined
  private again = false
  private closed = false

  constructor(options: TaskServiceOptions) {
    this.store = options.store
    this.workspaceId = options.workspaceId
    this.onChange = options.onChange
    // An editor saving a file makes several changes in a row: one read is enough.
    this.quietMs = options.quietMs ?? 150
  }

  /** The board as it is on disk now. Starts the watch when a folder is set. */
  async board(): Promise<TaskBoard> {
    await this.read()
    return this.current
  }

  /** Chooses the folder the tasks are read from, or none with null. */
  async setDir(dir: string | null): Promise<TaskBoard> {
    const wanted = dir?.trim() || null
    if (wanted !== null && !isAbsolute(wanted)) {
      throw new Error('Give the tasks folder as a full path.')
    }
    this.store.setTasksDir(this.workspaceId, wanted)
    return this.board()
  }

  /**
   * The text of a task's plan or of one of its subtasks, without its
   * frontmatter. The window names a task folder and a file: both must be ones
   * this service read itself, so no other file can be asked for.
   */
  /** True for the folder of a task on the board: only those may be opened from the window. */
  knows(folder: string): boolean {
    return this.current.tasks.some((candidate) => candidate.folder === folder)
  }

  async readFile(folder: string, file: string): Promise<string> {
    const task = this.current.tasks.find((candidate) => candidate.folder === folder)
    const known =
      task &&
      (task.entryFile === file ||
        task.specFile === file ||
        task.subtasks.some((subtask) => subtask.file === file))
    if (!task || !known) throw new Error('This file is not part of a task on the board.')
    // A task that is one file has the file as its folder, and "." as its entry.
    const content = await readFile(file === '.' ? task.folder : join(task.folder, file), 'utf8')
    return splitFrontmatter(content)?.body ?? content
  }

  close(): void {
    this.closed = true
    clearTimeout(this.pending)
    this.watcher?.close()
    this.watcher = undefined
  }

  private read(): Promise<void> {
    if (this.reading) {
      this.again = true
      return this.reading
    }
    this.reading = this.readOnce().finally(() => {
      this.reading = undefined
      if (this.again && !this.closed) {
        this.again = false
        void this.read()
      }
    })
    return this.reading
  }

  private async readOnce(): Promise<void> {
    const dir = this.store.tasksDir(this.workspaceId)
    let next: TaskBoard
    if (dir === null) {
      next = { dir: null, tasks: [] }
    } else {
      try {
        // The task contract, the personal projects' READMEs, or the mapping written for this repo.
        const mapping = this.store.mapping(this.workspaceId)
        const tasks =
          mapping === null
            ? await readTasks(dir)
            : await readMapped(dir, mapping === 'projects' ? README_PROJECTS : mapping)
        next = { dir, tasks }
      } catch (error) {
        next = { dir, tasks: [], error: error instanceof Error ? error.message : String(error) }
      }
    }
    if (this.closed) return
    this.watch(next.error ? null : dir)
    const changed = JSON.stringify(next) !== JSON.stringify(this.current)
    this.current = next
    if (changed) this.onChange(next)
  }

  private watch(dir: string | null): void {
    if (dir === this.watched && (this.watcher || dir === null)) return
    this.watcher?.close()
    this.watcher = undefined
    this.watched = dir ?? undefined
    if (dir === null) return
    try {
      this.watcher = watch(dir, { recursive: true }, () => this.changed())
      // The folder was removed or renamed: read again, which reports it.
      this.watcher.on('error', () => {
        this.watcher?.close()
        this.watcher = undefined
        this.changed()
      })
    } catch {
      // No watch on this system or folder: the board still loads, it just does not follow changes.
      this.watcher = undefined
    }
  }

  private changed(): void {
    if (this.closed) return
    clearTimeout(this.pending)
    this.pending = setTimeout(() => void this.read(), this.quietMs)
  }
}
