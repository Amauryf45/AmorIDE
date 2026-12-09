import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { MAIN_WORKSPACE, Store } from './store'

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

const demo = { id: 't1', workspaceId: MAIN_WORKSPACE.id, title: 'Demo', cwd: '/work/demo' }

describe('a new store', () => {
  it('has one workspace and no thread', () => {
    const store = memoryStore()
    expect(store.workspaces()).toEqual([MAIN_WORKSPACE])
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
    expect(second.workspaces()).toEqual([MAIN_WORKSPACE])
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
      'updated_at'
    ])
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
