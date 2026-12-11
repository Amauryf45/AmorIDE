// What the list of unsorted sessions shows and in which order. Pure functions: no React, no IPC.

import type { SessionSummary } from '../../shared/types'

/** The sessions of one folder. */
export interface SessionGroup {
  folder: string
  /** Most recent first. */
  sessions: SessionSummary[]
}

/** How many sessions of a folder are shown before "Show more". */
export const GROUP_PREVIEW = 5

/**
 * The sessions by the folder they worked in. Sorting is mostly a matter of
 * folders: what was done in a work repository goes to the work workspace. The
 * folder with the most recent session comes first.
 */
export function groupSessions(sessions: SessionSummary[]): SessionGroup[] {
  const groups = new Map<string, SessionSummary[]>()
  for (const session of sessions) {
    const folder = session.cwd ?? ''
    groups.set(folder, [...(groups.get(folder) ?? []), session])
  }
  const recentFirst = (a: SessionSummary, b: SessionSummary): number =>
    b.lastModified - a.lastModified
  return [...groups.entries()]
    .map(([folder, inFolder]) => ({ folder, sessions: [...inFolder].sort(recentFirst) }))
    .sort((a, b) => recentFirst(a.sessions[0], b.sessions[0]) || a.folder.localeCompare(b.folder))
}

/** A folder as shown in a list: the home folder is written "~". */
export function shortFolder(folder: string, home: string): string {
  if (home && folder === home) return '~'
  return home && folder.startsWith(`${home}/`) ? `~${folder.slice(home.length)}` : folder
}

/** How long ago a session changed, as it reads inside a sentence. */
export function changedAgo(changed: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - changed) / 60_000)
  if (minutes < 1) return 'less than a minute ago'
  return minutes === 1 ? 'a minute ago' : `${minutes} minutes ago`
}
