import { describe, expect, it } from 'vitest'
import type { HistoryItem } from '../../shared/types'
import { HISTORY_PAGE, pageOf } from './history'

const items = (count: number): HistoryItem[] =>
  Array.from({ length: count }, (_, index) => ({ kind: 'assistant', text: `Item ${index + 1}` }))
const texts = (page: { items: HistoryItem[] }): string[] =>
  page.items.map((item) => (item.kind === 'assistant' ? item.text : ''))

describe('a page of past messages', () => {
  it('is the whole session when it is short', () => {
    const page = pageOf(items(3))
    expect(texts(page)).toEqual(['Item 1', 'Item 2', 'Item 3'])
    expect(page.omitted).toBe(0)
  })

  it('is the end of a long session, and says how many older items remain', () => {
    const page = pageOf(items(HISTORY_PAGE + 50))
    expect(page.items).toHaveLength(HISTORY_PAGE)
    expect(texts(page).at(0)).toBe('Item 51')
    expect(texts(page).at(-1)).toBe(`Item ${HISTORY_PAGE + 50}`)
    expect(page.omitted).toBe(50)
  })

  it('goes back page by page to the first message, with nothing twice and nothing skipped', () => {
    const all = items(2 * HISTORY_PAGE + 100)
    const last = pageOf(all)
    const middle = pageOf(all, last.omitted)
    const first = pageOf(all, middle.omitted)
    expect([last.omitted, middle.omitted, first.omitted]).toEqual([HISTORY_PAGE + 100, 100, 0])
    expect([...texts(first), ...texts(middle), ...texts(last)]).toEqual(texts({ items: all }))
  })

  it('stays right when the session grew since the page before was read', () => {
    const before = items(HISTORY_PAGE + 10)
    const last = pageOf(before)
    // Two messages were added at the end in the meantime.
    const earlier = pageOf(items(HISTORY_PAGE + 12), last.omitted)
    expect(texts(earlier)).toEqual(texts({ items: before.slice(0, 10) }))
  })

  it('is empty before the first message, and for a position past the end reads the end', () => {
    expect(pageOf(items(5), 0)).toEqual({ items: [], omitted: 0 })
    expect(texts(pageOf(items(5), 99))).toHaveLength(5)
  })
})
