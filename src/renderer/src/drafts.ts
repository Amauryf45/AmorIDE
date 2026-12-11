// What is being written in each thread before it is sent. Pure functions: no React, no IPC.
//
// Kept in the window only, one per thread, so that what I type in one thread
// never leaves from another. Never written to disk: the app stores no message text.

import type { ImageAttachment, ImageMediaType } from '../../shared/types'

/** An image pasted into a message, not sent yet. */
export interface Attachment {
  id: string
  mediaType: ImageMediaType
  /** The image as a data URL, to show it before it is sent. */
  dataUrl: string
}

export interface Draft {
  text: string
  attachments: Attachment[]
}

export const EMPTY_DRAFT: Draft = { text: '', attachments: [] }

/** Nothing to send: no text but spaces, and no image. */
export function isEmpty(draft: Draft): boolean {
  return !draft.text.trim() && draft.attachments.length === 0
}

/** The images of a draft, as they are sent: the data URL without its "data:...;base64," head. */
export function toImages(attachments: Attachment[]): ImageAttachment[] {
  return attachments.map((attachment) => ({
    mediaType: attachment.mediaType,
    base64: attachment.dataUrl.slice(attachment.dataUrl.indexOf(',') + 1)
  }))
}

/**
 * The drafts after one of them changed. An empty draft is dropped, so that
 * threads with nothing written take no room.
 */
export function withDraft(
  drafts: Record<string, Draft>,
  threadId: string,
  change: (current: Draft) => Draft
): Record<string, Draft> {
  const next = change(drafts[threadId] ?? EMPTY_DRAFT)
  const rest = { ...drafts }
  delete rest[threadId]
  return next.text === '' && next.attachments.length === 0 ? rest : { ...rest, [threadId]: next }
}

/**
 * The draft after a message could not be sent: the message comes back to the
 * box, unless something new was written there in the meantime, which wins.
 */
export function restore(current: Draft, unsent: Draft): Draft {
  return isEmpty(current) ? unsent : current
}
