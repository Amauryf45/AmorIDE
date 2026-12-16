import { afterEach, describe, expect, it } from 'vitest'
import type { ThreadEvent, ThreadState } from '../shared/types'
import { FAKE_LONG_ITEMS, FAKE_SESSION, FakeBackend } from './backend/fake'
import { Store } from './store'
import { RECENT_MS, ThreadService } from './thread-service'

const open: ThreadService[] = []
afterEach(() => {
  for (const service of open.splice(0)) service.closeAll()
})

/** A service on the fake backend and the given store, and everything the window was told. */
function run(
  store: Store,
  now?: () => number
): {
  service: ThreadService
  seen: [string, ThreadEvent][]
  states: (threadId: string) => ThreadState[]
  until: (what: string, test: () => boolean) => Promise<void>
} {
  const seen: [string, ThreadEvent][] = []
  const service = new ThreadService({
    store,
    createBackend: (sink) => new FakeBackend(sink, { stepMs: 0 }),
    toWindow: (threadId, event) => seen.push([threadId, event]),
    now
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
        stepId: null,
        taskNoteFor: null,
        lastActivity: expect.any(Number),
        permissionMode: null,
        model: null,
        unread: false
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

describe('the model of a thread', () => {
  it("is Claude Code's list, and the one chosen is kept and used again after a restart", async () => {
    const store = new Store(':memory:')
    const first = run(store)
    const id = await first.service.create(demo)
    expect((await first.service.models(id)).map((m) => m.value)).toContain('fake-small')
    await first.service.setModel(id, 'fake-small')
    first.service.closeAll()

    const second = run(store)
    expect(second.service.list()[0].model).toBe('fake-small')
    await second.service.open(id)
    second.service.send(id, 'hello', [])
    await second.until('the turn', () =>
      second.seen.some(([, event]) => event.kind === 'init' && event.model === 'fake-small')
    )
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
        stepId: null,
        taskNoteFor: null,
        lastActivity: expect.any(Number),
        permissionMode: null,
        model: null,
        // Its answer came before the restart, and I never opened it: still unread.
        unread: true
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

describe('sessions made in VS Code or a terminal', () => {
  const ids = (list: { sessionId: string }[]): string[] => list.map((session) => session.sessionId)

  it('are listed unsorted, without the one that does not say where it worked', async () => {
    const { service } = run(new Store(':memory:'))
    const unsorted = await service.unsorted()
    expect(ids(unsorted.sessions)).toEqual([
      'fake-outside-fresh',
      'fake-outside-login',
      'fake-outside-trip',
      'fake-outside-long'
    ])
    expect(unsorted.hidden).toBe(0)
  })

  it('become a thread of a workspace, asleep, and leave the unsorted list for good', async () => {
    const store = new Store(':memory:')
    const { service, seen } = run(store)
    const thread = await service.importSession({
      sessionId: 'fake-outside-trip',
      workspaceId: 'personal'
    })
    expect(thread).toMatchObject({
      workspaceId: 'personal',
      title: 'Plan the trip',
      cwd: '/home/me/notes',
      state: 'idle',
      awake: false,
      taskId: null,
      // Last active when the session was, not when it was brought in.
      lastActivity: Date.UTC(2026, 10, 19, 9, 0, 0),
      permissionMode: null,
      unread: false
    })
    // Nothing was started, so nothing was sent.
    expect(seen).toEqual([])
    expect(ids((await service.unsorted()).sessions)).not.toContain('fake-outside-trip')

    // Asked for again, it is the thread it already is, where it already is.
    const again = await service.importSession({
      sessionId: 'fake-outside-trip',
      workspaceId: 'main'
    })
    expect(again).toMatchObject({ id: thread.id, workspaceId: 'personal' })
    expect(service.list()).toHaveLength(1)

    // Closed, it does not go back to be sorted a second time.
    service.close(thread.id)
    const after = await service.unsorted()
    expect(ids(after.sessions)).not.toContain('fake-outside-trip')
    expect(after.hidden).toBe(1)
  })

  it('open with their past messages, a long one a page at a time down to the first message', async () => {
    const { service } = run(new Store(':memory:'))
    const { id } = await service.importSession({
      sessionId: 'fake-outside-long',
      workspaceId: 'main'
    })
    const opened = await service.open(id)
    expect(opened.history?.items).toHaveLength(300)
    expect(opened.history?.omitted).toBe(FAKE_LONG_ITEMS - 300)
    expect(service.list()).toMatchObject([{ id, awake: true, state: 'idle' }])

    const middle = await service.earlierHistory(id, FAKE_LONG_ITEMS - 300)
    expect(middle.omitted).toBe(FAKE_LONG_ITEMS - 600)
    const first = await service.earlierHistory(id, middle.omitted)
    expect(first.omitted).toBe(0)
    expect(first.items[0]).toEqual({ kind: 'user', text: 'Old question 1', images: 0 })
    expect(first.items.length + middle.items.length + (opened.history?.items.length ?? 0)).toBe(
      FAKE_LONG_ITEMS
    )
  })

  it('take the folder they were listed for when they do not say where they worked, and a task', async () => {
    const { service } = run(new Store(':memory:'))
    const thread = await service.importSession({
      sessionId: FAKE_SESSION.sessionId,
      workspaceId: 'main',
      dir: '/work/demo',
      taskId: 'DEMO-101'
    })
    expect(thread).toMatchObject({ cwd: '/work/demo', taskId: 'DEMO-101', awake: false })
  })

  it('are refused when they are not found, or when no folder is known for them', async () => {
    const { service } = run(new Store(':memory:'))
    await expect(
      service.importSession({ sessionId: 'no-such-session', workspaceId: 'main' })
    ).rejects.toThrow('was not found')
    await expect(
      service.importSession({ sessionId: 'fake-outside-nowhere', workspaceId: 'main' })
    ).rejects.toThrow('does not say which folder')
    expect(service.list()).toEqual([])
  })

  it('can be hidden, stay hidden across a restart, and be brought back', async () => {
    const store = new Store(':memory:')
    const first = run(store)
    const hidden = await first.service.hideSessions(['fake-outside-login', 'fake-outside-long'])
    expect(ids(hidden.sessions)).toEqual(['fake-outside-fresh', 'fake-outside-trip'])
    expect(hidden.hidden).toBe(2)
    first.service.closeAll()

    const second = run(store)
    expect((await second.service.unsorted()).hidden).toBe(2)
    const back = await second.service.unhideSessions()
    expect(back.sessions).toHaveLength(4)
    expect(back.hidden).toBe(0)
  })

  it('have no earlier messages to ask for when the thread never had a session', async () => {
    const { service } = run(new Store(':memory:'))
    const id = await service.create(demo)
    expect(() => service.earlierHistory(id, 10)).toThrow('no earlier messages')
    expect(() => service.earlierHistory('nope', 10)).toThrow('no longer in the list')
  })
})

describe('a session that changed a moment ago outside the app', () => {
  const fresh = { sessionId: 'fake-outside-fresh', workspaceId: 'main' }

  it('is not opened until I say so', async () => {
    const { service, seen } = run(new Store(':memory:'))
    const { id } = await service.importSession(fresh)
    const held = await service.open(id)
    expect(held.history).toBeNull()
    expect(Date.now() - (held.changedOutside ?? 0)).toBeLessThan(RECENT_MS)
    expect(service.list()).toMatchObject([{ id, awake: false }])
    expect(seen).toEqual([])

    const opened = await service.open(id, true)
    expect(opened.changedOutside).toBeUndefined()
    expect(opened.history).not.toBeNull()
    expect(service.list()).toMatchObject([{ id, awake: true }])
  })

  it('is opened without a word once this app is the one that used it last', async () => {
    const store = new Store(':memory:')
    const first = run(store)
    const { id } = await first.service.importSession(fresh)
    await first.service.open(id, true)
    first.service.closeAll()

    // After a restart, the last change to the session is this app's own.
    const second = run(store)
    expect((await second.service.open(id)).changedOutside).toBeUndefined()

    // The same when the thread is closed and the session is brought back as a new thread.
    second.service.close(id)
    const back = await second.service.importSession({ ...fresh, dir: '/work/demo' })
    expect(back.id).not.toBe(id)
    expect((await second.service.open(back.id)).changedOutside).toBeUndefined()
  })

  it('is opened without a word when the change is not that recent', async () => {
    // The same session, looked at an hour later.
    const { service } = run(new Store(':memory:'), () => Date.now() + 60 * 60_000)
    const { id } = await service.importSession(fresh)
    const opened = await service.open(id)
    expect(opened.changedOutside).toBeUndefined()
    expect(service.list()).toMatchObject([{ id, awake: true }])
  })

  it('holds back a thread of this app too, when its session went on somewhere else since', async () => {
    // The app used the session long ago: what changed it two minutes ago was not the app.
    let clock = Date.now() - 60 * 60_000
    const store = new Store(':memory:', () => clock)
    const first = run(store)
    const { id } = await first.service.importSession(fresh)
    await first.service.open(id, true)
    first.service.closeAll()

    clock = Date.now()
    const second = run(store)
    expect((await second.service.open(id)).changedOutside).toBeDefined()
  })
})

describe('the step of a thread (R5)', () => {
  it('is kept from creation, can change while asleep, and comes back after a restart', async () => {
    const store = new Store(':memory:')
    const first = run(store)
    const id = await first.service.create({ ...demo, taskId: 'DEMO-101', stepId: 't1.2' })
    expect(first.service.list()).toMatchObject([{ id, taskId: 'DEMO-101', stepId: 't1.2' }])
    first.service.closeAll()

    const second = run(store)
    second.service.linkStep(id, 't1.3')
    expect(second.service.list()).toMatchObject([{ id, stepId: 't1.3', awake: false }])
    expect(() => second.service.linkStep('nope', 't1.1')).toThrow('no longer in the list')
  })
})

describe('the permission mode', () => {
  const initOf = (seen: [string, ThreadEvent][], threadId: string): ThreadEvent | undefined =>
    seen.filter(([id, event]) => id === threadId && event.kind === 'init').at(-1)?.[1]

  it('is kept for the thread, which opens again in it, and new threads start in it', async () => {
    const store = new Store(':memory:')
    const before = run(store)
    const first = await before.service.create(demo)
    await before.service.setPermissionMode(first, 'auto')
    expect(store.thread(first)?.permissionMode).toBe('auto')
    before.service.closeAll()

    // After a restart, opened again: it starts in auto, not in the default mode.
    const { service, seen, until } = run(store)
    await service.open(first)
    service.send(first, 'hello', [])
    await until('a turn', () => initOf(seen, first) !== undefined)
    expect(initOf(seen, first)).toMatchObject({ permissionMode: 'auto' })

    // A new thread starts in the mode chosen last.
    const second = await service.create(demo)
    service.send(second, 'hello', [])
    await until('a turn', () => initOf(seen, second) !== undefined)
    expect(initOf(seen, second)).toMatchObject({ permissionMode: 'auto' })
  })

  it('does not make plan mode where new threads start', async () => {
    const store = new Store(':memory:')
    const { service } = run(store)
    const id = await service.create(demo)
    await service.setPermissionMode(id, 'acceptEdits')
    await service.setPermissionMode(id, 'plan')
    expect(store.thread(id)?.permissionMode).toBe('plan')
    expect(store.defaultMode()).toBe('acceptEdits')
  })
})

describe('a thread that wants a look', () => {
  /** A service that records when a thread wants a look. */
  function watched(store: Store): {
    service: ThreadService
    seen: [string, ThreadEvent][]
    calls: [string, string][]
    until: (what: string, test: () => boolean) => Promise<void>
  } {
    const calls: [string, string][] = []
    const seen: [string, ThreadEvent][] = []
    const service = new ThreadService({
      store,
      createBackend: (sink) => new FakeBackend(sink, { stepMs: 0 }),
      toWindow: (threadId, event) => seen.push([threadId, event]),
      onAttention: (threadId, why) => calls.push([threadId, why])
    })
    open.push(service)
    const until = async (what: string, test: () => boolean): Promise<void> => {
      const deadline = Date.now() + 3000
      while (!test()) {
        if (Date.now() > deadline) throw new Error(`Waited too long for: ${what}`)
        await new Promise((resolve) => setTimeout(resolve, 2))
      }
    }
    return { service, seen, calls, until }
  }

  it('says when a turn ended, keeps the answer unread until seen, even across a restart', async () => {
    const store = new Store(':memory:')
    const { service, calls, until } = watched(store)
    const id = await service.create(demo)
    service.send(id, 'hello', [])
    await until('an answer', () => calls.length > 0)
    expect(calls).toEqual([[id, 'answered']])
    expect(store.thread(id)?.unread).toBe(true)
    expect(service.list()[0].unread).toBe(true)
    service.markSeen(id)
    expect(store.thread(id)?.unread).toBe(false)
  })

  it('says when a thread needs me', async () => {
    const store = new Store(':memory:')
    const { service, calls, until } = watched(store)
    const id = await service.create(demo)
    service.send(id, 'scenario: approval', [])
    await until('a question', () => calls.some(([, why]) => why === 'needs-you'))
    expect(calls[0]).toEqual([id, 'needs-you'])
  })

  it('keeps quiet about a turn I stopped myself', async () => {
    const store = new Store(':memory:')
    const { service, calls, seen, until } = watched(store)
    const id = await service.create(demo)
    service.send(id, 'scenario: long', [])
    await until('it runs', () =>
      seen.some(([, event]) => event.kind === 'state' && event.state === 'running')
    )
    await service.interrupt(id)
    await until('the turn ends', () => seen.some(([, event]) => event.kind === 'result'))
    expect(calls).toEqual([])
    expect(store.thread(id)?.unread).toBe(false)
  })
})
