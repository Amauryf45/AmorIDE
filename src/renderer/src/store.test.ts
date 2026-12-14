import { beforeEach, describe, expect, it } from 'vitest'
import { NO_FRONT, frontOf, setFront, useApp } from './store'

const CWD = '/work/demo'

beforeEach(() => {
  useApp.setState({ threads: [], fronts: {}, workspaceId: 'main' })
})

describe('the store of the window (R1)', () => {
  it('leaves the past messages and the other threads as they were when a word streams in', () => {
    const { dispatch } = useApp.getState()
    dispatch({ type: 'created', id: 'a', workspaceId: 'main', cwd: CWD, title: 'A' })
    dispatch({ type: 'created', id: 'b', workspaceId: 'main', cwd: CWD, title: 'B' })
    dispatch({ type: 'userMessage', id: 'a', text: 'Hello', images: [] })
    const [beforeA, beforeB] = useApp.getState().threads

    dispatch({ type: 'event', id: 'a', event: { kind: 'delta', text: 'Hi' }, at: 1 })
    const [afterA, afterB] = useApp.getState().threads

    // The same objects: a part of the window that reads them has nothing to draw again.
    expect(afterB).toBe(beforeB)
    expect(afterA.items).toBe(beforeA.items)
    expect(afterA.tasks).toBe(beforeA.tasks)
    expect(afterA.approvals).toBe(beforeA.approvals)
    // Only the reply being written changed.
    expect(afterA.streaming).toBe('Hi')
  })

  it('keeps what is in front per workspace', () => {
    setFront({ task: '/tasks/DEMO-101', thread: 'a' })
    useApp.setState({ workspaceId: 'personal' })
    expect(frontOf(useApp.getState())).toEqual(NO_FRONT)
    setFront({ view: 'sessions' })
    useApp.setState({ workspaceId: 'main' })
    expect(frontOf(useApp.getState())).toMatchObject({
      task: '/tasks/DEMO-101',
      thread: 'a',
      view: 'board'
    })
  })
})
