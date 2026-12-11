import { describe, expect, it } from 'vitest'
import { EMPTY_DRAFT, isEmpty, restore, toImages, withDraft, type Draft } from './drafts'

const image = { id: 'i1', mediaType: 'image/png' as const, dataUrl: 'data:image/png;base64,AAAA' }

describe('a draft', () => {
  it('is empty with no text but spaces and no image', () => {
    expect(isEmpty(EMPTY_DRAFT)).toBe(true)
    expect(isEmpty({ text: '  \n ', attachments: [] })).toBe(true)
    expect(isEmpty({ text: 'hi', attachments: [] })).toBe(false)
    expect(isEmpty({ text: '', attachments: [image] })).toBe(false)
  })

  it('sends its images without the head of the data URL', () => {
    expect(toImages([image])).toEqual([{ mediaType: 'image/png', base64: 'AAAA' }])
  })
})

describe('the drafts of the threads', () => {
  it('are kept one per thread, and a change to one leaves the others alone', () => {
    let drafts: Record<string, Draft> = {}
    drafts = withDraft(drafts, 'a', (d) => ({ ...d, text: 'for a' }))
    drafts = withDraft(drafts, 'b', (d) => ({ ...d, attachments: [image] }))
    drafts = withDraft(drafts, 'a', (d) => ({ ...d, text: `${d.text}, more` }))
    expect(drafts).toEqual({
      a: { text: 'for a, more', attachments: [] },
      b: { text: '', attachments: [image] }
    })
  })

  it('drop a draft once it is emptied, but keep one of spaces being typed', () => {
    let drafts = withDraft({}, 'a', () => ({ text: 'x', attachments: [] }))
    drafts = withDraft(drafts, 'a', () => EMPTY_DRAFT)
    expect(drafts).toEqual({})
    // A space typed first is part of what is being written.
    expect(withDraft({}, 'a', () => ({ text: ' ', attachments: [] }))).toEqual({
      a: { text: ' ', attachments: [] }
    })
  })
})

describe('a message that could not be sent', () => {
  const unsent: Draft = { text: 'lost words', attachments: [image] }

  it('comes back to an empty box', () => {
    expect(restore(EMPTY_DRAFT, unsent)).toEqual(unsent)
  })

  it('does not replace what was written meanwhile', () => {
    const typed: Draft = { text: 'newer', attachments: [] }
    expect(restore(typed, unsent)).toEqual(typed)
  })
})
