// A long session is shown a page at a time, from its end.

import type { HistoryItem, SessionHistory } from '../../shared/types'

/** How many items of a session are read at once. */
export const HISTORY_PAGE = 300

/**
 * One page of a session's items: the last ones, or with `before` the ones
 * that come just before that position. `omitted` is the position of the first
 * item returned, which is also how many older ones remain. Positions count
 * from the start of the session, so they stay right when the session grows.
 */
export function pageOf(items: HistoryItem[], before?: number): SessionHistory {
  const end = Math.max(0, Math.min(before ?? items.length, items.length))
  const start = Math.max(0, end - HISTORY_PAGE)
  return { items: items.slice(start, end), omitted: start }
}
