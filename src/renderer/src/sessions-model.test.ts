import { describe, expect, it } from 'vitest'
import type { SessionSummary } from '../../shared/types'
import { changedAgo, groupSessions, shortFolder } from './sessions-model'

const session = (sessionId: string, cwd: string, lastModified: number): SessionSummary => ({
  sessionId,
  title: `Session ${sessionId}`,
  lastModified,
  cwd
})

describe('the unsorted sessions', () => {
  it('are shown by folder, the folder used last first, and in a folder the most recent first', () => {
    const groups = groupSessions([
      session('a', '/work/demo', 100),
      session('b', '/home/me/notes', 300),
      session('c', '/work/demo', 200),
      session('d', '/work/other', 50)
    ])
    expect(groups.map((group) => [group.folder, group.sessions.map((s) => s.sessionId)])).toEqual([
      ['/home/me/notes', ['b']],
      ['/work/demo', ['c', 'a']],
      ['/work/other', ['d']]
    ])
  })

  it('give no group when there is none', () => {
    expect(groupSessions([])).toEqual([])
  })
})

describe('a folder in a list', () => {
  it('shows the home folder as ~', () => {
    expect(shortFolder('/home/me/notes', '/home/me')).toBe('~/notes')
    expect(shortFolder('/home/me', '/home/me')).toBe('~')
  })

  it('is left as it is outside the home folder, or when the home folder is not known', () => {
    expect(shortFolder('/home/meadow/notes', '/home/me')).toBe('/home/meadow/notes')
    expect(shortFolder('/work/demo', '')).toBe('/work/demo')
  })
})

describe('how long ago a session changed', () => {
  it('reads as part of a sentence', () => {
    const now = 10_000_000
    expect(changedAgo(now - 20_000, now)).toBe('less than a minute ago')
    expect(changedAgo(now - 60_000, now)).toBe('a minute ago')
    expect(changedAgo(now - 7 * 60_000, now)).toBe('7 minutes ago')
    // A clock that went back must not show a negative time.
    expect(changedAgo(now + 5000, now)).toBe('less than a minute ago')
  })
})
