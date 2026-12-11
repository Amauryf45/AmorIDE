import { afterEach, describe, expect, it } from 'vitest'
import type { ThreadEvent, ThreadState } from '../../shared/types'
import {
  FAKE_COMMANDS,
  FAKE_HISTORY,
  FAKE_LONG_ITEMS,
  FAKE_QUESTIONS,
  FAKE_SESSION,
  FakeBackend
} from './fake'
import { StateTracker } from './state'

type Kind = ThreadEvent['kind']
type Of<K extends Kind> = Extract<ThreadEvent, { kind: K }>

/**
 * A fake backend that plays as fast as it can, and everything the window would
 * be told about one thread: what the backend reports, plus the states.
 */
function setup(): {
  backend: FakeBackend
  events: ThreadEvent[]
  of: <K extends Kind>(kind: K) => Of<K>[]
  states: () => ThreadState[]
  until: (what: string, test: () => boolean) => Promise<void>
} {
  const events: ThreadEvent[] = []
  const tracker = new StateTracker((_threadId, event) => events.push(event))
  const backend = new FakeBackend(tracker.sink, { stepMs: 0 })
  open.push(backend)
  const of = <K extends Kind>(kind: K): Of<K>[] =>
    events.filter((event): event is Of<K> => event.kind === kind)
  return {
    backend,
    events,
    of,
    states: () => of('state').map((event) => event.state),
    until: async (what, test) => {
      const deadline = Date.now() + 3000
      while (!test()) {
        if (Date.now() > deadline) {
          throw new Error(
            `Waited too long for: ${what}. Got: ${events.map((e) => e.kind).join(' ')}`
          )
        }
        await new Promise((resolve) => setTimeout(resolve, 2))
      }
    }
  }
}

const open: FakeBackend[] = []
afterEach(() => {
  for (const backend of open.splice(0)) backend.closeAll()
})

const said = (events: ThreadEvent[]): string[] =>
  events.flatMap((event) =>
    event.kind === 'assistant' && !event.fromSubagent
      ? event.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : []))
      : []
  )

describe('a plain message', () => {
  it('is answered in pieces, then whole, and the thread goes back to idle', async () => {
    const { backend, events, of, states, until } = setup()
    const id = await backend.start({ cwd: '/work/demo', title: 'Demo' })
    backend.send(id, 'hello there')
    await until('idle again', () => states().at(-1) === 'idle')

    expect(states()).toEqual(['running', 'idle'])
    expect(
      of('delta')
        .map((event) => event.text)
        .join('')
    ).toBe('You said: hello there')
    expect(said(events)).toEqual(['You said: hello there'])
    expect(of('result')).toMatchObject([{ isError: false, subtype: 'success' }])
    expect(of('init')).toMatchObject([{ cwd: '/work/demo', permissionMode: 'default' }])
  })

  it('says how many images came with it', async () => {
    const { backend, events, states, until } = setup()
    const id = await backend.start({ cwd: '/work/demo', title: 'Demo' })
    backend.send(id, 'look', [{ mediaType: 'image/png', base64: 'AAAA' }])
    await until('idle again', () => states().at(-1) === 'idle')
    expect(said(events)).toEqual(['You said: look I see 1 image.'])
  })

  it('waits for the turn before it when the thread is busy', async () => {
    const { backend, events, of, until } = setup()
    const id = await backend.start({ cwd: '/work/demo', title: 'Demo' })
    backend.send(id, 'first')
    backend.send(id, 'second')
    await until('two results', () => of('result').length === 2)
    expect(said(events)).toEqual(['You said: first', 'You said: second'])
  })
})

describe('a thread', () => {
  it('gets the list of commands shortly after it starts, before any message', async () => {
    const { backend, of, until } = setup()
    await backend.start({ cwd: '/work/demo', title: 'Demo' })
    await until('commands', () => of('commands').length === 1)
    expect(of('commands')[0].commands).toEqual(FAKE_COMMANDS)
  })

  it('lists sessions made elsewhere, the most recent first, one of them changed a moment ago', async () => {
    const { backend } = setup()
    const before = Date.now()
    const outside = await backend.listOutsideSessions()
    expect(outside.map((session) => session.sessionId)).toEqual([
      'fake-outside-fresh',
      'fake-outside-login',
      'fake-outside-trip',
      'fake-outside-long',
      'fake-outside-nowhere'
    ])
    expect(outside.map((s) => s.lastModified)).toEqual(
      [...outside.map((s) => s.lastModified)].sort((a, b) => b - a)
    )
    expect(before - outside[0].lastModified).toBeLessThan(5 * 60_000)
    expect(outside.at(-1)?.cwd).toBeUndefined()

    expect(await backend.sessionInfo('fake-outside-trip')).toMatchObject({
      title: 'Plan the trip',
      cwd: '/home/me/notes'
    })
    expect(await backend.sessionInfo(FAKE_SESSION.sessionId)).toEqual(FAKE_SESSION)
    expect(await backend.sessionInfo('no-such-session')).toBeUndefined()
  })

  it('reads a long session a page at a time', async () => {
    const { backend } = setup()
    const last = await backend.history('/work/demo', 'fake-outside-long')
    expect(last.items).toHaveLength(300)
    expect(last.omitted).toBe(FAKE_LONG_ITEMS - 300)
    expect(last.items.at(-1)).toEqual({ kind: 'assistant', text: `Old answer ${FAKE_LONG_ITEMS}` })
    const first = await backend.history('/work/demo', 'fake-outside-long', 100)
    expect(first.omitted).toBe(0)
    expect(first.items).toHaveLength(100)
    expect(first.items[0]).toEqual({ kind: 'user', text: 'Old question 1', images: 0 })
  })

  it('continues a past session under the same session id', async () => {
    const { backend, of, until } = setup()
    expect(await backend.listSessions()).toEqual([FAKE_SESSION])
    expect(await backend.history('/work/demo', FAKE_SESSION.sessionId)).toEqual(FAKE_HISTORY)

    const id = await backend.start({
      cwd: '/work/demo',
      title: 'Demo',
      resume: FAKE_SESSION.sessionId
    })
    backend.send(id, 'still there?')
    await until('init', () => of('init').length === 1)
    expect(of('init')[0].sessionId).toBe(FAKE_SESSION.sessionId)
  })

  it('refuses a message for a thread it does not know', async () => {
    const { backend } = setup()
    expect(() => backend.send('nope', 'hello')).toThrow('Unknown thread nope')
  })

  it('ends in the error state when the backend fails', async () => {
    const { backend, of, states, until } = setup()
    const id = await backend.start({ cwd: '/work/demo', title: 'Demo' })
    backend.send(id, 'scenario: failure')
    await until('error', () => states().at(-1) === 'error')
    expect(of('error')).toHaveLength(1)
    expect(of('result')).toHaveLength(0)
  })
})

describe('an approval', () => {
  it('holds the thread in "waiting" until it is allowed', async () => {
    const { backend, events, of, states, until } = setup()
    const id = await backend.start({ cwd: '/work/demo', title: 'Demo' })
    backend.send(id, 'scenario: approval')
    await until('approval asked', () => of('approval').length === 1)

    expect(states().at(-1)).toBe('waiting')
    const asked = of('approval')[0]
    expect(asked).toMatchObject({
      toolName: 'Write',
      input: { file_path: '/work/demo/hello.txt' }
    })

    backend.resolveApproval(id, asked.requestId, { allow: true })
    await until('idle again', () => states().at(-1) === 'idle')
    expect(states()).toEqual(['running', 'waiting', 'running', 'idle'])
    expect(of('approval_resolved')).toEqual([
      { kind: 'approval_resolved', requestId: asked.requestId }
    ])
    expect(said(events)).toEqual(['I wrote hello.txt.'])
  })

  it('tells Claude when it is denied', async () => {
    const { backend, events, of, states, until } = setup()
    const id = await backend.start({ cwd: '/work/demo', title: 'Demo' })
    backend.send(id, 'scenario: approval')
    await until('approval asked', () => of('approval').length === 1)
    backend.resolveApproval(id, of('approval')[0].requestId, { allow: false })
    await until('idle again', () => states().at(-1) === 'idle')
    expect(said(events)).toEqual(['I did not write the file.'])
  })

  it('is not asked when the permission mode allows edits', async () => {
    const { backend, events, of, states, until } = setup()
    const id = await backend.start({ cwd: '/work/demo', title: 'Demo' })
    await backend.setPermissionMode(id, 'acceptEdits')
    backend.send(id, 'scenario: approval')
    await until('idle again', () => states().at(-1) === 'idle')
    expect(of('approval')).toHaveLength(0)
    expect(said(events)).toEqual(['I wrote hello.txt.'])
    expect(of('init')[0].permissionMode).toBe('acceptEdits')
  })

  it('is withdrawn when the turn is stopped while it waits', async () => {
    const { backend, of, states, until } = setup()
    const id = await backend.start({ cwd: '/work/demo', title: 'Demo' })
    backend.send(id, 'scenario: approval')
    await until('approval asked', () => of('approval').length === 1)
    await backend.interrupt(id)
    await until('idle again', () => states().at(-1) === 'idle')
    expect(of('approval_resolved')).toHaveLength(1)
    expect(of('result')).toMatchObject([{ isError: true }])
  })
})

describe('Stop', () => {
  it('ends a running turn early', async () => {
    const { backend, of, states, until } = setup()
    const id = await backend.start({ cwd: '/work/demo', title: 'Demo' })
    backend.send(id, 'scenario: long')
    await until('some output', () => of('delta').length > 10)
    await backend.interrupt(id)
    await until('idle again', () => states().at(-1) === 'idle')

    expect(of('result')).toMatchObject([{ isError: true, subtype: 'error_during_execution' }])
    const linesAtStop = of('assistant').length
    expect(linesAtStop).toBeLessThan(400)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(of('assistant')).toHaveLength(linesAtStop)
  })

  it('does nothing on a thread that is not running', async () => {
    const { backend, events } = setup()
    const id = await backend.start({ cwd: '/work/demo', title: 'Demo' })
    await backend.interrupt(id)
    expect(events.filter((event) => event.kind !== 'commands')).toEqual([])
  })
})

describe('subagents and background commands', () => {
  it('outlive the turn, and the thread speaks again by itself when they end', async () => {
    const { backend, events, of, states, until } = setup()
    const id = await backend.start({ cwd: '/work/demo', title: 'Demo' })
    backend.send(id, 'scenario: subagents')
    await until('the second turn to end', () => of('result').length === 2)

    // The turn ended while they ran: not idle. When the last one ended the thread
    // was idle for a moment, then started a turn with no message from the user.
    expect(states()).toEqual(['running', 'background', 'idle', 'running', 'idle'])
    expect(said(events)).toEqual(['Both are running. I will report when they finish.', 'ALL DONE'])

    const patches = of('task').map((event) => event.patch)
    const ended = patches.filter((patch) => patch.status && patch.status !== 'running')
    expect(ended.map((patch) => [patch.id, patch.status]).sort()).toEqual([
      ['task-a', 'completed'],
      ['task-b', 'completed'],
      ['task-c', 'completed']
    ])
    expect(patches.find((patch) => patch.id === 'task-c')).toMatchObject({
      parentId: 'task-a',
      kind: 'shell'
    })
    expect(patches.find((patch) => patch.id === 'task-a' && patch.summary)?.summary).toBe(
      'There are 4 files.'
    )
  })

  it("report a subagent's tool calls under the tool call that started it", async () => {
    const { backend, of, until } = setup()
    const id = await backend.start({ cwd: '/work/demo', title: 'Demo' })
    backend.send(id, 'scenario: subagents')
    await until('the second turn to end', () => of('result').length === 2)
    const fromSubagents = of('assistant').filter((event) => event.fromSubagent)
    expect(fromSubagents).toMatchObject([{ parentToolUseId: 'tool-a' }])
  })

  it('can be stopped one by one', async () => {
    const { backend, events, of, states, until } = setup()
    const id = await backend.start({ cwd: '/work/demo', title: 'Demo' })
    backend.send(id, 'scenario: slow subagent')
    await until('background', () => states().at(-1) === 'background')

    await backend.stopTask(id, 'task-slow')
    await until('the second turn to end', () => of('result').length === 2)
    expect(states().at(-1)).toBe('idle')
    expect(of('task').at(-1)?.patch).toMatchObject({ id: 'task-slow', status: 'stopped' })
    expect(said(events).at(-1)).toBe('The subagent was stopped.')
  })
})

describe('a question from Claude (P1)', () => {
  it('reaches the app as an approval with the questions and their options', async () => {
    const { backend, of, states, until } = setup()
    const id = await backend.start({ cwd: '/work/demo', title: 'Demo' })
    backend.send(id, 'scenario: question')
    await until('question asked', () => of('approval').length === 1)

    expect(states().at(-1)).toBe('waiting')
    expect(of('approval')[0]).toMatchObject({
      toolName: 'AskUserQuestion',
      input: {
        questions: [
          { question: FAKE_QUESTIONS.drink, multiSelect: false },
          { question: FAKE_QUESTIONS.extras, multiSelect: true }
        ]
      }
    })
  })

  it('gets the answers back, by question', async () => {
    const { backend, events, of, states, until } = setup()
    const id = await backend.start({ cwd: '/work/demo', title: 'Demo' })
    backend.send(id, 'scenario: question')
    await until('question asked', () => of('approval').length === 1)
    backend.resolveApproval(id, of('approval')[0].requestId, {
      allow: true,
      answers: { [FAKE_QUESTIONS.drink]: 'Coffee', [FAKE_QUESTIONS.extras]: 'Sugar, Napkin' }
    })
    await until('idle again', () => states().at(-1) === 'idle')
    expect(said(events)).toEqual(['Drink: Coffee. Extras: Sugar, Napkin.'])
  })

  it('is told when I skip it', async () => {
    const { backend, events, of, states, until } = setup()
    const id = await backend.start({ cwd: '/work/demo', title: 'Demo' })
    backend.send(id, 'scenario: question')
    await until('question asked', () => of('approval').length === 1)
    backend.resolveApproval(id, of('approval')[0].requestId, {
      allow: false,
      message: 'Not now.'
    })
    await until('idle again', () => states().at(-1) === 'idle')
    expect(said(events)).toEqual(['No answer came. I was told: Not now.'])
  })
})

describe('a plan proposed in plan mode (P2)', () => {
  it('reaches the app with its text, and approving it ends plan mode', async () => {
    const { backend, events, of, states, until } = setup()
    const id = await backend.start({ cwd: '/work/demo', title: 'Demo', permissionMode: 'plan' })
    backend.send(id, 'scenario: plan')
    await until('plan proposed', () => of('approval').length === 1)

    expect(states().at(-1)).toBe('waiting')
    expect(of('approval')[0]).toMatchObject({
      toolName: 'ExitPlanMode',
      input: { planFilePath: '/work/demo/.claude/plans/say-hi.md' }
    })
    backend.resolveApproval(id, of('approval')[0].requestId, { allow: true })
    await until('idle again', () => states().at(-1) === 'idle')
    expect(of('mode')).toEqual([{ kind: 'mode', mode: 'default' }])
    expect(said(events)).toEqual(['The plan is approved. I start now.'])
  })

  it('goes on in the mode chosen with the approval', async () => {
    const { backend, of, states, until } = setup()
    const id = await backend.start({ cwd: '/work/demo', title: 'Demo', permissionMode: 'plan' })
    backend.send(id, 'scenario: plan')
    await until('plan proposed', () => of('approval').length === 1)
    backend.resolveApproval(id, of('approval')[0].requestId, { allow: true, mode: 'acceptEdits' })
    await until('idle again', () => states().at(-1) === 'idle')
    expect(of('mode')).toEqual([{ kind: 'mode', mode: 'acceptEdits' }])

    // The mode holds for the next turn: an edit is no longer asked about.
    backend.send(id, 'scenario: approval')
    await until('second turn over', () => of('result').length === 2)
    expect(of('approval')).toHaveLength(1)
  })

  it('stays in plan mode and passes on what should change when it is sent back', async () => {
    const { backend, events, of, states, until } = setup()
    const id = await backend.start({ cwd: '/work/demo', title: 'Demo', permissionMode: 'plan' })
    backend.send(id, 'scenario: plan')
    await until('plan proposed', () => of('approval').length === 1)
    backend.resolveApproval(id, of('approval')[0].requestId, {
      allow: false,
      message: 'Use a .md file.'
    })
    await until('idle again', () => states().at(-1) === 'idle')
    expect(of('mode')).toEqual([])
    expect(said(events)).toEqual(['The plan was not approved. I was told: Use a .md file.'])
  })
})
