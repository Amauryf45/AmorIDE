// What the IDE itself remembers between two runs: workspaces, and for each
// thread where it lives, which Claude Code session it is, and its last state.
//
// Never stored here: message text, tool input, images, credentials. The
// conversation stays in Claude Code's own session files; this store only
// points to it by session id.

import { DatabaseSync } from 'node:sqlite'
import type { PermissionModeName, ThreadState, Workspace } from '../shared/types'

export interface StoredThread {
  id: string
  workspaceId: string
  title: string
  /** The folder the thread works in. */
  cwd: string
  /** The Claude Code session that holds the conversation. Null until the first turn. */
  sessionId: string | null
  /** The task this thread is about, when one was chosen. */
  taskId: string | null
  /** The step (subtask) of that task the thread is about, by the step's id. */
  stepId: string | null
  /**
   * The task I was last asked about telling Claude, whatever I answered. While
   * it is the linked task, the question is not asked again.
   */
  taskNoteFor: string | null
  /** The permission mode the thread was last in. Null when none was ever seen. */
  permissionMode: PermissionModeName | null
  /** The model I chose for the thread. Null: the one from my settings. */
  model: string | null
  /** A turn ended and I have not opened the thread since. */
  unread: boolean
  /** The state the thread was last known to be in. */
  lastState: ThreadState
  createdAt: number
  updatedAt: number
}

/**
 * The two workspaces a new store has. The first keeps the id "main" it had when
 * it was the only one, so that threads made before the second existed stay in it.
 */
export const WORK: Workspace = { id: 'main', name: 'Work' }
export const PERSONAL: Workspace = { id: 'personal', name: 'Personal' }

/**
 * Each entry brings the file from one version to the next. Entries are only
 * ever added at the end: a store written by an older app is brought up to date
 * when it is opened.
 */
const MIGRATIONS: string[] = [
  `CREATE TABLE workspaces (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     position INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE threads (
     id TEXT PRIMARY KEY,
     workspace_id TEXT NOT NULL REFERENCES workspaces(id),
     title TEXT NOT NULL,
     cwd TEXT NOT NULL,
     session_id TEXT,
     task_id TEXT,
     last_state TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   ) STRICT;
   INSERT INTO workspaces (id, name, position) VALUES ('main', 'Main', 0);`,
  // The folder a workspace reads its tasks from.
  `ALTER TABLE workspaces ADD COLUMN tasks_dir TEXT;`,
  // Two workspaces, work and personal, and a place for small things to remember.
  `UPDATE workspaces SET name = 'Work' WHERE id = 'main' AND name = 'Main';
   INSERT INTO workspaces (id, name, position) VALUES ('personal', 'Personal', 1);
   CREATE TABLE settings (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL
   ) STRICT;`,
  // The task for which "tell Claude about it?" was answered, for each thread.
  `ALTER TABLE threads ADD COLUMN task_note_for TEXT;`,
  // What the app remembers about a Claude Code session, whether or not it is a
  // thread now: when I hid it from the unsorted list, and when the app last used it.
  `CREATE TABLE sessions (
     session_id TEXT PRIMARY KEY,
     hidden_at INTEGER,
     seen_at INTEGER
   ) STRICT;`,
  // The step of its task a thread is about, and the colour I gave a task.
  `ALTER TABLE threads ADD COLUMN step_id TEXT;
   CREATE TABLE task_colors (
     workspace_id TEXT NOT NULL REFERENCES workspaces(id),
     task_id TEXT NOT NULL,
     color TEXT NOT NULL,
     PRIMARY KEY (workspace_id, task_id)
   ) STRICT;`,
  // How a ticket id becomes a link in this workspace, like https://example.com/browse/{id}.
  `ALTER TABLE workspaces ADD COLUMN ticket_url TEXT;`,
  // The permission mode a thread was last in, so it opens again in it.
  `ALTER TABLE threads ADD COLUMN permission_mode TEXT;`,
  // An answer that came while I was not looking at the thread, kept until I open it.
  `ALTER TABLE threads ADD COLUMN unread INTEGER NOT NULL DEFAULT 0;`,
  // The model I chose for a thread, so it opens again on it.
  `ALTER TABLE threads ADD COLUMN model TEXT;`
]

interface ThreadRow {
  id: string
  workspace_id: string
  title: string
  cwd: string
  session_id: string | null
  task_id: string | null
  step_id: string | null
  task_note_for: string | null
  permission_mode: string | null
  model: string | null
  unread: number
  last_state: string
  created_at: number
  updated_at: number
}

function fromRow(row: ThreadRow): StoredThread {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    title: row.title,
    cwd: row.cwd,
    sessionId: row.session_id,
    taskId: row.task_id,
    stepId: row.step_id,
    taskNoteFor: row.task_note_for,
    permissionMode: row.permission_mode as PermissionModeName | null,
    model: row.model,
    unread: row.unread === 1,
    lastState: row.last_state as ThreadState,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export class Store {
  private readonly db: DatabaseSync

  /** `path` is a file, or ":memory:" for a store that is gone when the app quits. */
  constructor(
    path: string,
    private readonly now: () => number = Date.now
  ) {
    this.db = new DatabaseSync(path)
    this.db.exec('PRAGMA foreign_keys = ON')
    this.migrate()
  }

  private migrate(): void {
    const row = this.db.prepare('PRAGMA user_version').get() as { user_version: number }
    const version = row.user_version
    if (version > MIGRATIONS.length) {
      throw new Error(
        'This store was written by a newer AmorIDE. Update the app, or move the store file away.'
      )
    }
    for (let next = version; next < MIGRATIONS.length; next++) {
      this.db.exec('BEGIN')
      try {
        this.db.exec(MIGRATIONS[next])
        this.db.exec(`PRAGMA user_version = ${next + 1}`)
        this.db.exec('COMMIT')
      } catch (error) {
        this.db.exec('ROLLBACK')
        throw error
      }
    }
  }

  workspaces(): Workspace[] {
    return this.db
      .prepare('SELECT id, name FROM workspaces ORDER BY position, name')
      .all() as unknown as Workspace[]
  }

  /** The workspace that was in front last, or the first one when that is not known. */
  activeWorkspace(): string {
    const row = this.db
      .prepare("SELECT value FROM settings WHERE key = 'active_workspace'")
      .get() as { value: string } | undefined
    const all = this.workspaces()
    return all.find((workspace) => workspace.id === row?.value)?.id ?? all[0].id
  }

  setActiveWorkspace(workspaceId: string): void {
    this.db
      .prepare(
        `INSERT INTO settings (key, value) VALUES ('active_workspace', ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`
      )
      .run(workspaceId)
  }

  /** The folder a workspace reads its tasks from, or null when none was chosen. */
  tasksDir(workspaceId: string): string | null {
    const row = this.db
      .prepare('SELECT tasks_dir FROM workspaces WHERE id = ?')
      .get(workspaceId) as { tasks_dir: string | null } | undefined
    return row?.tasks_dir ?? null
  }

  setTasksDir(workspaceId: string, dir: string | null): void {
    this.db.prepare('UPDATE workspaces SET tasks_dir = ? WHERE id = ?').run(dir, workspaceId)
  }

  /** The link pattern of each workspace's tickets, `{id}` standing for the ticket id. */
  ticketUrls(): Record<string, string | null> {
    const rows = this.db.prepare('SELECT id, ticket_url FROM workspaces').all() as {
      id: string
      ticket_url: string | null
    }[]
    return Object.fromEntries(rows.map((row) => [row.id, row.ticket_url]))
  }

  setTicketUrl(workspaceId: string, pattern: string | null): void {
    this.db.prepare('UPDATE workspaces SET ticket_url = ? WHERE id = ?').run(pattern, workspaceId)
  }

  /** Every thread, oldest first. */
  threads(): StoredThread[] {
    const rows = this.db
      .prepare('SELECT * FROM threads ORDER BY created_at, rowid')
      .all() as unknown as ThreadRow[]
    return rows.map(fromRow)
  }

  thread(id: string): StoredThread | undefined {
    const row = this.db.prepare('SELECT * FROM threads WHERE id = ?').get(id) as
      ThreadRow | undefined
    return row ? fromRow(row) : undefined
  }

  addThread(thread: {
    id: string
    workspaceId: string
    title: string
    cwd: string
    sessionId?: string
    taskId?: string | null
    stepId?: string | null
    /** When it last did something, for a session made earlier somewhere else. Left out: now. */
    lastActivity?: number
  }): StoredThread {
    const at = this.now()
    this.db
      .prepare(
        `INSERT INTO threads (id, workspace_id, title, cwd, session_id, task_id, step_id, last_state, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'idle', ?, ?)`
      )
      .run(
        thread.id,
        thread.workspaceId,
        thread.title,
        thread.cwd,
        thread.sessionId ?? null,
        thread.taskId ?? null,
        thread.taskId ? (thread.stepId ?? null) : null,
        at,
        thread.lastActivity ?? at
      )
    return this.thread(thread.id)!
  }

  setSession(id: string, sessionId: string): void {
    this.db
      .prepare(
        'UPDATE threads SET session_id = ?, updated_at = ? WHERE id = ? AND session_id IS NOT ?'
      )
      .run(sessionId, this.now(), id, sessionId)
  }

  setLastState(id: string, state: ThreadState): void {
    this.db
      .prepare('UPDATE threads SET last_state = ?, updated_at = ? WHERE id = ? AND last_state != ?')
      .run(state, this.now(), id, state)
  }

  setTitle(id: string, title: string): void {
    this.db
      .prepare('UPDATE threads SET title = ?, updated_at = ? WHERE id = ?')
      .run(title, this.now(), id)
  }

  /** Links the thread to a task, or removes the link with null. A step of the task before is dropped. */
  linkTask(id: string, taskId: string | null): void {
    this.db
      .prepare(
        `UPDATE threads SET task_id = ?, updated_at = ?,
           step_id = CASE WHEN task_id IS ? THEN step_id ELSE NULL END
         WHERE id = ?`
      )
      .run(taskId, this.now(), taskId, id)
  }

  /** Links the thread to a step of its task, or to no step with null. Refused without a task. */
  linkStep(id: string, stepId: string | null): void {
    const thread = this.thread(id)
    if (!thread) return
    if (stepId !== null && thread.taskId === null) {
      throw new Error('Link the thread to a task before choosing a step.')
    }
    this.db
      .prepare('UPDATE threads SET step_id = ?, updated_at = ? WHERE id = ?')
      .run(stepId, this.now(), id)
  }

  /** The colours I gave the tasks of a workspace, by task id. A task not in it has its default. */
  taskColors(workspaceId: string): Record<string, string> {
    const rows = this.db
      .prepare('SELECT task_id, color FROM task_colors WHERE workspace_id = ?')
      .all(workspaceId) as { task_id: string; color: string }[]
    return Object.fromEntries(rows.map((row) => [row.task_id, row.color]))
  }

  /** Gives a task a colour, or takes it back to its default with null. */
  setTaskColor(workspaceId: string, taskId: string, color: string | null): void {
    if (color === null) {
      this.db
        .prepare('DELETE FROM task_colors WHERE workspace_id = ? AND task_id = ?')
        .run(workspaceId, taskId)
      return
    }
    this.db
      .prepare(
        `INSERT INTO task_colors (workspace_id, task_id, color) VALUES (?, ?, ?)
         ON CONFLICT (workspace_id, task_id) DO UPDATE SET color = excluded.color`
      )
      .run(workspaceId, taskId, color)
  }

  /**
   * Remembers that the question about telling Claude was answered for this
   * task. Answering is not the thread doing something: the time is left alone.
   */
  setUnread(id: string, unread: boolean): void {
    this.db.prepare('UPDATE threads SET unread = ? WHERE id = ?').run(unread ? 1 : 0, id)
  }

  setModel(id: string, model: string | null): void {
    this.db.prepare('UPDATE threads SET model = ? WHERE id = ?').run(model, id)
  }

  setPermissionMode(id: string, mode: PermissionModeName): void {
    this.db.prepare('UPDATE threads SET permission_mode = ? WHERE id = ?').run(mode, id)
  }

  /** Folders I added to a workspace's files, beyond its threads' folders and its tasks folder. */
  extraFolders(workspaceId: string): string[] {
    const row = this.db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get(`folders:${workspaceId}`) as { value: string } | undefined
    try {
      const list = JSON.parse(row?.value ?? '[]') as unknown
      return Array.isArray(list)
        ? list.filter((entry): entry is string => typeof entry === 'string')
        : []
    } catch {
      return []
    }
  }

  addExtraFolder(workspaceId: string, folder: string): void {
    const list = [...new Set([...this.extraFolders(workspaceId), folder])]
    this.db
      .prepare(
        `INSERT INTO settings (key, value) VALUES (?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`
      )
      .run(`folders:${workspaceId}`, JSON.stringify(list))
  }

  /** The mode I last chose for a thread: new threads start in it. */
  defaultMode(): PermissionModeName | null {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = 'default_mode'").get() as
      { value: string } | undefined
    return (row?.value as PermissionModeName | undefined) ?? null
  }

  setDefaultMode(mode: PermissionModeName): void {
    this.db
      .prepare(
        `INSERT INTO settings (key, value) VALUES ('default_mode', ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`
      )
      .run(mode)
  }

  setTaskNoteFor(id: string, taskId: string): void {
    this.db.prepare('UPDATE threads SET task_note_for = ? WHERE id = ?').run(taskId, id)
  }

  /**
   * Notes that this app is using a session right now. It is kept by session
   * and not by thread: a thread that is closed and brought back is the same
   * session, used by the same app.
   */
  setSessionSeen(sessionId: string): void {
    this.db
      .prepare(
        `INSERT INTO sessions (session_id, seen_at) VALUES (?, ?)
         ON CONFLICT (session_id) DO UPDATE SET seen_at = excluded.seen_at`
      )
      .run(sessionId, this.now())
  }

  /** When this app last used a session, or null when it never did. */
  sessionSeen(sessionId: string): number | null {
    const row = this.db
      .prepare('SELECT seen_at FROM sessions WHERE session_id = ?')
      .get(sessionId) as { seen_at: number | null } | undefined
    return row?.seen_at ?? null
  }

  /** The past sessions I took off the unsorted list, by session id. */
  hiddenSessions(): Set<string> {
    const rows = this.db
      .prepare('SELECT session_id FROM sessions WHERE hidden_at IS NOT NULL')
      .all() as { session_id: string }[]
    return new Set(rows.map((row) => row.session_id))
  }

  hideSessions(sessionIds: string[]): void {
    const hide = this.db.prepare(
      `INSERT INTO sessions (session_id, hidden_at) VALUES (?, ?)
       ON CONFLICT (session_id) DO UPDATE SET hidden_at = excluded.hidden_at`
    )
    for (const sessionId of sessionIds) hide.run(sessionId, this.now())
  }

  unhideSessions(): void {
    this.db.exec('UPDATE sessions SET hidden_at = NULL')
  }

  /** Forgets the thread. Its conversation stays in Claude Code's session files. */
  removeThread(id: string): void {
    this.db.prepare('DELETE FROM threads WHERE id = ?').run(id)
  }

  close(): void {
    this.db.close()
  }
}
