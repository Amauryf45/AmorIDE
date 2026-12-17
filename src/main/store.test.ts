import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { PERSONAL, Store, WORK } from './store'

const folders: string[] = []
/** A store file in a folder of its own, removed after the test. */
function storeFile(): string {
  const folder = mkdtempSync(join(tmpdir(), 'amoride-store-'))
  folders.push(folder)
  return join(folder, 'amoride.db')
}
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

/** A store in memory whose clock gives 1000, 1001, 1002... */
function memoryStore(): Store {
  let tick = 1000
  return new Store(':memory:', () => tick++)
}

const demo = { id: 't1', workspaceId: WORK.id, title: 'Demo', cwd: '/work/demo' }

describe('a new store', () => {
  it('has two workspaces, work and personal, and no thread', () => {
    const store = memoryStore()
    expect(store.workspaces()).toEqual([WORK, PERSONAL])
    expect(store.threads()).toEqual([])
  })
})

describe('threads', () => {
  it('are kept with where they live, and start idle with no session', () => {
    const store = memoryStore()
    expect(store.addThread(demo)).toEqual({
      ...demo,
      sessionId: null,
      taskId: null,
      stepId: null,
      taskNoteFor: null,
      permissionMode: null,
      model: null,
      unread: false,
      lastState: 'idle',
      createdAt: 1000,
      updatedAt: 1000
    })
  })

  it('come back oldest first', () => {
    const store = memoryStore()
    store.addThread({ ...demo, id: 'b' })
    store.addThread({ ...demo, id: 'a' })
    expect(store.threads().map((thread) => thread.id)).toEqual(['b', 'a'])
  })

  it('remember their session, their last state and their task', () => {
    const store = memoryStore()
    store.addThread(demo)
    store.setSession('t1', 'session-9')
    store.setLastState('t1', 'waiting')
    store.linkTask('t1', 'task-42')
    expect(store.thread('t1')).toMatchObject({
      sessionId: 'session-9',
      lastState: 'waiting',
      taskId: 'task-42',
      updatedAt: 1003
    })
    store.linkTask('t1', null)
    expect(store.thread('t1')?.taskId).toBeNull()
  })

  it('can start with their task, and be renamed', () => {
    const store = memoryStore()
    store.addThread({ ...demo, taskId: 'task-42' })
    expect(store.thread('t1')).toMatchObject({ taskId: 'task-42', title: 'Demo' })
    store.setTitle('t1', 'A better name')
    expect(store.thread('t1')).toMatchObject({ title: 'A better name', updatedAt: 1001 })
  })

  it('remember the task I answered for about telling Claude, without counting as activity', () => {
    const path = storeFile()
    let tick = 1000
    const first = new Store(path, () => tick++)
    first.addThread({ ...demo, taskId: 'task-42' })
    expect(first.thread('t1')?.taskNoteFor).toBeNull()
    first.setTaskNoteFor('t1', 'task-42')
    first.close()

    const second = new Store(path)
    expect(second.thread('t1')).toMatchObject({ taskNoteFor: 'task-42', updatedAt: 1000 })
    second.close()
  })

  it('made of a session from somewhere else keep when that session last did something', () => {
    const store = memoryStore()
    const thread = store.addThread({ ...demo, sessionId: 'session-9', lastActivity: 42 })
    // Created now, so that it comes last in the list, but last active when the session was.
    expect(thread).toMatchObject({ createdAt: 1000, updatedAt: 42, sessionId: 'session-9' })
  })

  it('are not touched by a change that changes nothing', () => {
    const store = memoryStore()
    store.addThread({ ...demo, sessionId: 'session-9' })
    store.setSession('t1', 'session-9')
    store.setLastState('t1', 'idle')
    expect(store.thread('t1')?.updatedAt).toBe(1000)
  })

  it('must belong to a workspace that exists', () => {
    const store = memoryStore()
    expect(() => store.addThread({ ...demo, workspaceId: 'nowhere' })).toThrow()
    expect(store.threads()).toEqual([])
  })

  it('can be removed, and a change to one that is gone does nothing', () => {
    const store = memoryStore()
    store.addThread(demo)
    store.removeThread('t1')
    store.setLastState('t1', 'running')
    expect(store.thread('t1')).toBeUndefined()
    expect(store.threads()).toEqual([])
  })
})

describe('a store file', () => {
  it('gives back after a restart what was written before it', () => {
    const path = storeFile()
    const first = new Store(path)
    first.addThread({ ...demo, sessionId: 'session-9' })
    first.setLastState('t1', 'running')
    first.close()

    const second = new Store(path)
    expect(second.threads()).toMatchObject([
      { id: 't1', title: 'Demo', cwd: '/work/demo', sessionId: 'session-9', lastState: 'running' }
    ])
    expect(second.workspaces()).toEqual([WORK, PERSONAL])
    second.close()
  })

  it('holds no column for message text', () => {
    const path = storeFile()
    new Store(path).close()
    const db = new DatabaseSync(path)
    const columns = (db.prepare('PRAGMA table_info(threads)').all() as { name: string }[]).map(
      (column) => column.name
    )
    db.close()
    expect(columns).toEqual([
      'id',
      'workspace_id',
      'title',
      'cwd',
      'session_id',
      'task_id',
      'last_state',
      'created_at',
      'updated_at',
      'task_note_for',
      'step_id',
      'permission_mode',
      'unread',
      'model'
    ])
    // What is kept about sessions is ids and times, nothing of what was said in them.
    const kept = new DatabaseSync(path)
    const sessionColumns = (
      kept.prepare('PRAGMA table_info(sessions)').all() as { name: string }[]
    ).map((column) => column.name)
    kept.close()
    expect(sessionColumns).toEqual(['session_id', 'hidden_at', 'seen_at'])
  })

  it('remembers the folder a workspace reads its tasks from', () => {
    const path = storeFile()
    const first = new Store(path)
    expect(first.tasksDir(WORK.id)).toBeNull()
    first.setTasksDir(WORK.id, '/work/notes/tasks')
    first.close()

    const second = new Store(path)
    expect(second.tasksDir(WORK.id)).toBe('/work/notes/tasks')
    second.setTasksDir(WORK.id, null)
    expect(second.tasksDir(WORK.id)).toBeNull()
    second.close()
  })

  it('brings a file written by an earlier app up to date, keeping what it holds', () => {
    const path = storeFile()
    // The store as its first version made it: no tasks folder on a workspace.
    const old = new DatabaseSync(path)
    old.exec(`
      CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, position INTEGER NOT NULL) STRICT;
      CREATE TABLE threads (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
        title TEXT NOT NULL, cwd TEXT NOT NULL, session_id TEXT, task_id TEXT,
        last_state TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      ) STRICT;
      INSERT INTO workspaces (id, name, position) VALUES ('main', 'Main', 0);
      INSERT INTO threads VALUES ('t1', 'main', 'Old thread', '/work/demo', 's1', NULL, 'idle', 1, 1);
      PRAGMA user_version = 1;
    `)
    old.close()

    const store = new Store(path)
    // The thread made when there was one workspace is in Work, and Personal now exists.
    expect(store.threads()).toMatchObject([
      { id: 't1', title: 'Old thread', sessionId: 's1', workspaceId: WORK.id }
    ])
    expect(store.workspaces()).toEqual([WORK, PERSONAL])
    // It was never asked about telling Claude its task.
    expect(store.thread('t1')?.taskNoteFor).toBeNull()
    store.setTasksDir(WORK.id, '/work/notes/tasks')
    expect(store.tasksDir(WORK.id)).toBe('/work/notes/tasks')
    store.close()
  })

  it('remembers which workspace was in front, and starts with the first', () => {
    const path = storeFile()
    const first = new Store(path)
    expect(first.activeWorkspace()).toBe(WORK.id)
    first.setActiveWorkspace(PERSONAL.id)
    first.setActiveWorkspace(PERSONAL.id)
    first.close()

    const second = new Store(path)
    expect(second.activeWorkspace()).toBe(PERSONAL.id)
    second.close()
  })

  it('keeps a tasks folder for each workspace', () => {
    const store = memoryStore()
    store.setTasksDir(WORK.id, '/work/notes/tasks')
    store.setTasksDir(PERSONAL.id, '/home/me/projects')
    expect(store.tasksDir(WORK.id)).toBe('/work/notes/tasks')
    expect(store.tasksDir(PERSONAL.id)).toBe('/home/me/projects')
  })

  it('refuses a file written by a newer app instead of guessing', () => {
    const path = storeFile()
    new Store(path).close()
    const db = new DatabaseSync(path)
    db.exec('PRAGMA user_version = 99')
    db.close()
    expect(() => new Store(path)).toThrow('written by a newer AmorIDE')
  })
})

describe('what is remembered about sessions', () => {
  it('is which ones I hid, across a restart, until I bring them back', () => {
    const path = storeFile()
    const first = new Store(path)
    expect(first.hiddenSessions()).toEqual(new Set())
    first.hideSessions(['s1', 's2'])
    first.hideSessions(['s2'])
    first.close()

    const second = new Store(path)
    expect(second.hiddenSessions()).toEqual(new Set(['s1', 's2']))
    second.unhideSessions()
    expect(second.hiddenSessions()).toEqual(new Set())
    second.close()
  })

  it('is when the app last used each one, whether hidden or not', () => {
    const store = memoryStore()
    expect(store.sessionSeen('s1')).toBeNull()
    store.setSessionSeen('s1')
    store.hideSessions(['s1'])
    store.setSessionSeen('s1')
    expect(store.sessionSeen('s1')).toBe(1002)
    expect(store.hiddenSessions()).toEqual(new Set(['s1']))
    // Bringing hidden sessions back does not forget when they were used.
    store.unhideSessions()
    expect(store.sessionSeen('s1')).toBe(1002)
    // A session that was only hidden was never used.
    store.hideSessions(['s2'])
    expect(store.sessionSeen('s2')).toBeNull()
  })
})

describe('steps and colours (R5)', () => {
  it('keep the step of a thread, drop it when the task changes, and refuse a step without a task', () => {
    const store = memoryStore()
    store.addThread({ ...demo, taskId: 'task-42', stepId: 't1.2' })
    expect(store.thread('t1')?.stepId).toBe('t1.2')
    store.linkStep('t1', 't1.3')
    expect(store.thread('t1')?.stepId).toBe('t1.3')
    // Linked again to the same task: the step stays.
    store.linkTask('t1', 'task-42')
    expect(store.thread('t1')?.stepId).toBe('t1.3')
    store.linkTask('t1', 'task-43')
    expect(store.thread('t1')).toMatchObject({ taskId: 'task-43', stepId: null })
    store.linkTask('t1', null)
    expect(() => store.linkStep('t1', 't1.1')).toThrow('Link the thread to a task')
    // A step given without a task is not kept.
    store.addThread({ ...demo, id: 't2', stepId: 't1.2' })
    expect(store.thread('t2')?.stepId).toBeNull()
  })

  it('keep a colour per task and workspace, across a restart, and forget it on null', () => {
    const path = storeFile()
    const first = new Store(path)
    expect(first.taskColors(WORK.id)).toEqual({})
    first.setTaskColor(WORK.id, 'DEMO-1', '#2f5bff')
    first.setTaskColor(WORK.id, 'DEMO-1', '#00a88f')
    first.setTaskColor(PERSONAL.id, 'DEMO-1', '#f0308a')
    first.close()

    const second = new Store(path)
    expect(second.taskColors(WORK.id)).toEqual({ 'DEMO-1': '#00a88f' })
    expect(second.taskColors(PERSONAL.id)).toEqual({ 'DEMO-1': '#f0308a' })
    second.setTaskColor(WORK.id, 'DEMO-1', null)
    expect(second.taskColors(WORK.id)).toEqual({})
    second.close()
  })
})

describe('ticket links', () => {
  it('keeps a pattern per workspace, and clears it', () => {
    const store = memoryStore()
    expect(store.ticketUrls()).toEqual({ main: null, personal: null })
    store.setTicketUrl('main', 'https://tickets.example.com/browse/{id}')
    expect(store.ticketUrls()).toEqual({
      main: 'https://tickets.example.com/browse/{id}',
      personal: null
    })
    store.setTicketUrl('main', null)
    expect(store.ticketUrls().main).toBeNull()
  })
})

describe('workspaces (M3)', () => {
  const mapping = {
    version: 1 as const,
    root: 'docs/tasks',
    unit: 'file' as const,
    match: '*.md',
    fields: {},
    statuses: []
  }

  it('can be added after the others, with an id from the name, and a mapping', () => {
    const store = memoryStore()
    const id = store.addWorkspace('Side app', '/code/side', mapping)
    expect(id).toBe('side-app')
    expect(store.addWorkspace('Side app', '/code/other', 'contract')).toBe('side-app-2')
    expect(store.workspaces().map((w) => [w.id, w.mapping])).toEqual([
      ['main', 'contract'],
      ['personal', 'projects'],
      ['side-app', 'custom'],
      ['side-app-2', 'contract']
    ])
    expect(store.tasksDir(id)).toBe('/code/side')
    expect(store.mapping(id)).toEqual(mapping)
    expect(store.mapping('personal')).toBe('projects')
    expect(store.mapping('main')).toBeNull()
  })

  it('can be renamed, given another mapping, and put away but not the last one', () => {
    const store = memoryStore()
    store.renameWorkspace('personal', 'Home')
    store.setMapping('personal', 'contract')
    expect(store.workspaces()[1]).toEqual({ id: 'personal', name: 'Home', mapping: 'contract' })
    store.hideWorkspace('personal')
    expect(store.workspaces().map((w) => w.id)).toEqual(['main'])
    expect(() => store.hideWorkspace('main')).toThrow('last workspace')
  })

  it('keep their layout across a restart', () => {
    const file = storeFile()
    const first = new Store(file)
    first.setLayout('main', { terminals: { cwds: ['/a', '/b'], active: 1, open: true } })
    first.close()
    const second = new Store(file)
    expect(second.layout('main')).toEqual({
      terminals: { cwds: ['/a', '/b'], active: 1, open: true }
    })
    expect(second.layout('personal')).toEqual({})
    second.close()
  })
})
