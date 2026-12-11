import { afterEach, describe, expect, it } from 'vitest'
import type { ThreadEvent, ThreadState } from '../shared/types'
import { FAKE_SESSION, FakeBackend } from './backend/fake'
import { Store } from './store'
import { ThreadService } from './thread-service'

const open: ThreadService[] = []
afterEach(() => {
  for (const service of open.splice(0)) service.closeAll()
})

/** A service on the fake backend and the given store, and everything the window was told. */
function run(store: Store): {
  service: ThreadService
  seen: [string, ThreadEvent][]
  states: (threadId: string) => ThreadState[]
  until: (what: string, test: () => boolean) => Promise<void>
} {
  const seen: [string, ThreadEvent][] = []
  const service = new ThreadService({
    store,
    createBackend: (sink) => new FakeBackend(sink, { stepMs: 0 }),
    toWindow: (threadId, event) => seen.push([threadId, event])
  })
  open.push(service)
  return {
    service,
    seen,
    states: (threadId) =>
      seen.flatMap(([id, event]) =>
        id === threadId && event.kind === 'state' ? [event.state] : []
      ),
    until: async (what, test) => {
      const deadline = Date.now() + 3000
      while (!test()) {
        if (Date.now() > deadline) throw new Error(`Waited too long for: ${what}`)
        await new Promise((resolve) => setTimeout(resolve, 2))
      }
    }
  }
}

const demo = { workspaceId: 'main', cwd: '/work/demo', title: 'Demo' }

describe('a thread that is created', () => {
  it('is listed, awake and idle, in the main workspace', async () => {
    const store = new Store(':memory:')
    const { service } = run(store)
    const id = await service.create(demo)
    expect(service.list()).toEqual([
      {
        id,
        workspaceId: 'main',
        title: 'Demo',
        cwd: '/work/demo',
        state: 'idle',
        awake: true,
        taskId: null,
        taskNoteFor: null,
        lastActivity: expect.any(Number)
      }
    ])
    expect(store.thread(id)).toMatchObject({ workspaceId: 'main', sessionId: null })
  })

  it('has its session and its state written down as they become known', async () => {
    const store = new Store(':memory:')
    const { service, states, until } = run(store)
    const id = await service.create(demo)

    service.send(id, 'scenario: approval', [])
    await until('needs me', () => states(id).at(-1) === 'waiting')
    expect(store.thread(id)).toMatchObject({ lastState: 'waiting' })
    expect(store.thread(id)?.sessionId).toMatch(/^fake-session-/)
  })

  it('keeps the session it continues, when started from a past session', async () => {
    const store = new Store(':memory:')
    const { service } = run(store)
    const id = await service.create({ ...demo, resume: FAKE_SESSION.sessionId })
    expect(store.thread(id)?.sessionId).toBe(FAKE_SESSION.sessionId)
  })
})

describe('after a restart (T6)', () => {
  /** Runs a thread to the wanted state, then quits and starts again on the same store. */
  async function restartIn(
    message: string,
    wanted: ThreadState
  ): Promise<{ store: Store; id: string; second: ReturnType<typeof run> }> {
    const store = new Store(':memory:')
    const first = run(store)
    const id = await first.service.create(demo)
    first.service.send(id, message, [])
    await first.until(wanted, () => first.states(id).at(-1) === wanted)
    first.service.closeAll()
    return { store, id, second: run(store) }
  }

  it('lists a thread that was idle as idle and asleep', async () => {
    const { id, second } = await restartIn('hello', 'idle')
    expect(second.service.list()).toEqual([
      {
        id,
        workspaceId: 'main',
        title: 'Demo',
        cwd: '/work/demo',
        state: 'idle',
        awake: false,
        taskId: null,
        taskNoteFor: null,
        lastActivity: expect.any(Number)
      }
    ])
  })

  it.each([
    ['working', 'scenario: long', 'running'],
    ['waiting for me', 'scenario: approval', 'waiting'],
    ['in background work', 'scenario: slow subagent', 'background']
  ] as const)('shows a thread that was %s as interrupted', async (_name, message, state) => {
    const { id, second } = await restartIn(message, state)
    expect(second.service.list()).toMatchObject([{ id, state: 'interrupted', awake: false }])
  })

  it('still shows it as interrupted after a second restart without a resume', async () => {
    const { store, id, second } = await restartIn('scenario: long', 'running')
    second.service.closeAll()
    const third = run(store)
    expect(third.service.list()).toMatchObject([{ id, state: 'interrupted' }])
  })

  it('reopens it with its messages, idle, and sends nothing', async () => {
    const { store, id, second } = await restartIn('scenario: long', 'running')
    const sessionId = store.thread(id)?.sessionId

    const opened = await second.service.open(id)
    expect(opened).toEqual({
      history: {
        omitted: 0,
        items: [{ kind: 'assistant', text: `Earlier messages of ${sessionId}.` }]
      }
    })
    expect(second.service.list()).toMatchObject([{ id, state: 'idle', awake: true }])
    expect(second.states(id)).toEqual(['interrupted', 'idle'])
    // No turn was started: nothing but states and the list of commands reached the window.
    await second.until('commands', () => second.seen.some(([, event]) => event.kind === 'commands'))
    expect(second.seen.map(([, event]) => event.kind).sort()).toEqual([
      'commands',
      'state',
      'state'
    ])
    expect(store.thread(id)?.lastState).toBe('idle')
  })

  it('continues the same session once reopened', async () => {
    const { store, id, second } = await restartIn('hello', 'idle')
    const sessionId = store.thread(id)?.sessionId
    await second.service.open(id)
    second.service.send(id, 'again', [])
    await second.until('a reply', () => second.seen.some(([, event]) => event.kind === 'result'))
    const init = second.seen.map(([, event]) => event).find((event) => event.kind === 'init')
    expect(init).toMatchObject({ sessionId })
  })

  it('starts one process when the thread is opened twice at once', async () => {
    const { id, second } = await restartIn('hello', 'idle')
    await Promise.all([second.service.open(id), second.service.open(id)])
    await second.until('commands', () => second.seen.some(([, event]) => event.kind === 'commands'))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(second.seen.filter(([, event]) => event.kind === 'commands')).toHaveLength(1)
  })

  it('opens the thread even when its past messages cannot be read', async () => {
    const store = new Store(':memory:')
    const first = run(store)
    const id = await first.service.create({ ...demo, resume: 'fake-session-lost' })
    first.service.closeAll()

    const second = run(store)
    expect(await second.service.open(id)).toEqual({
      history: null,
      historyError: 'No session fake-session-lost.'
    })
    expect(second.service.list()).toMatchObject([{ id, awake: true }])
  })

  it('refuses to use a thread that was not opened yet', async () => {
    const { id, second } = await restartIn('hello', 'idle')
    expect(() => second.service.send(id, 'hello', [])).toThrow('Open this thread before using it.')
  })
})

describe('the name and the last activity of a thread', () => {
  it('can be renamed, also while asleep, and the name is kept', async () => {
    const store = new Store(':memory:')
    const first = run(store)
    const id = await first.service.create(demo)
    first.service.rename(id, 'Dark mode, second try')
    first.service.closeAll()

    const second = run(store)
    expect(second.service.list()).toMatchObject([{ id, title: 'Dark mode, second try' }])
    second.service.rename(id, 'Dark mode')
    expect(second.service.list()).toMatchObject([{ id, title: 'Dark mode', awake: false }])
    expect(() => second.service.rename('nope', 'X')).toThrow('no longer in the list')
  })

  it('moves forward when the thread does something', async () => {
    let tick = 1000
    const store = new Store(':memory:', () => tick++)
    const { service, states, until } = run(store)
    const id = await service.create(demo)
    const created = service.list()[0].lastActivity

    service.send(id, 'hello', [])
    await until('idle again', () => states(id).at(-1) === 'idle')
    expect(service.list()[0].lastActivity).toBeGreaterThan(created)
  })
})

describe('workspaces', () => {
  it('keep each thread in the workspace it was created in, across a restart', async () => {
    const store = new Store(':memory:')
    const first = run(store)
    const work = await first.service.create(demo)
    const personal = await first.service.create({ ...demo, workspaceId: 'personal', title: 'Mine' })
    first.service.closeAll()

    const second = run(store)
    expect(second.service.list().map((thread) => [thread.id, thread.workspaceId])).toEqual([
      [work, 'main'],
      [personal, 'personal']
    ])
  })

  it('refuse a thread for a workspace that does not exist, and leave nothing behind', async () => {
    const store = new Store(':memory:')
    const { service } = run(store)
    await expect(service.create({ ...demo, workspaceId: 'nowhere' })).rejects.toThrow()
    expect(service.list()).toEqual([])
  })
})

describe('closing a thread', () => {
  it('removes it from the list and from the store, and stops what it was doing', async () => {
    const store = new Store(':memory:')
    const { service, seen, states, until } = run(store)
    const id = await service.create(demo)
    service.send(id, 'scenario: long', [])
    await until('working', () => states(id).at(-1) === 'running')

    service.close(id)
    const told = seen.length
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(seen).toHaveLength(told)
    expect(service.list()).toEqual([])
    expect(store.threads()).toEqual([])
    await expect(service.open(id)).rejects.toThrow('no longer in the list')
  })

  it('works on a thread that is asleep', async () => {
    const store = new Store(':memory:')
    const first = run(store)
    const id = await first.service.create(demo)
    first.service.closeAll()
    const second = run(store)
    second.service.close(id)
    expect(second.service.list()).toEqual([])
  })
})

describe('the link from a thread to a task', () => {
  it('is kept across a restart, can be changed, and can be removed', async () => {
    const store = new Store(':memory:')
    const first = run(store)
    const id = await first.service.create(demo)
    first.service.link(id, 'DEMO-101')
    expect(first.service.list()).toMatchObject([{ id, taskId: 'DEMO-101' }])
    first.service.closeAll()

    // The thread is asleep after the restart: the link can still be changed.
    const second = run(store)
    expect(second.service.list()).toMatchObject([{ id, taskId: 'DEMO-101', awake: false }])
    second.service.link(id, 'DEMO-102')
    expect(second.service.list()).toMatchObject([{ id, taskId: 'DEMO-102' }])
    second.service.link(id, null)
    expect(second.service.list()).toMatchObject([{ id, taskId: null }])
  })

  it('can be made when the thread is created', async () => {
    const store = new Store(':memory:')
    const { service } = run(store)
    const linked = await service.create({ ...demo, taskId: 'DEMO-101' })
    const free = await service.create({ ...demo, taskId: null })
    expect(service.list().map((thread) => [thread.id, thread.taskId])).toEqual([
      [linked, 'DEMO-101'],
      [free, null]
    ])
  })

  it('refuses a thread that is not in the list', () => {
    const { service } = run(new Store(':memory:'))
    expect(() => service.link('nope', 'DEMO-101')).toThrow('no longer in the list')
    expect(() => service.taskNoteAnswered('nope', 'DEMO-101')).toThrow('no longer in the list')
  })

  it('remembers across a restart that I answered about telling Claude the task', async () => {
    const store = new Store(':memory:')
    const first = run(store)
    const id = await first.service.create({ ...demo, taskId: 'DEMO-101' })
    expect(first.service.list()).toMatchObject([{ id, taskNoteFor: null }])
    first.service.taskNoteAnswered(id, 'DEMO-101')
    first.service.closeAll()

    const second = run(store)
    expect(second.service.list()).toMatchObject([
      { id, taskId: 'DEMO-101', taskNoteFor: 'DEMO-101' }
    ])
    // Linked to another task: the answer stays about the first one.
    second.service.link(id, 'DEMO-102')
    expect(second.service.list()).toMatchObject([
      { id, taskId: 'DEMO-102', taskNoteFor: 'DEMO-101' }
    ])
  })
})
