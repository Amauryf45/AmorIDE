// Checks on what the window sends. The window shows Claude output and Markdown
// files, so the main process does not trust it to have checked anything.

import { isAbsolute } from 'node:path'
import type { ImageAttachment, PermissionModeName, StartThreadOptions } from '../shared/types'

const MODES: readonly string[] = [
  'default',
  'acceptEdits',
  'bypassPermissions',
  'plan',
  'dontAsk',
  'auto'
] satisfies PermissionModeName[]
const MAX_TITLE = 200

/** Throws a message fit to show to the user when a thread cannot be started as asked. */
export function checkStartOptions(options: unknown): StartThreadOptions {
  const asked = (options ?? {}) as Record<string, unknown>
  const { cwd, title, resume, permissionMode } = asked
  if (typeof cwd !== 'string' || !isAbsolute(cwd.trim())) {
    throw new Error('Choose a folder for the thread, as a full path.')
  }
  if (typeof title !== 'string' || !title.trim()) throw new Error('The thread needs a name.')
  if (resume !== undefined && (typeof resume !== 'string' || !resume)) {
    throw new Error('The session to continue could not be read.')
  }
  if (
    permissionMode !== undefined &&
    (typeof permissionMode !== 'string' || !MODES.includes(permissionMode))
  ) {
    throw new Error('This permission mode is not known.')
  }
  return {
    cwd: cwd.trim(),
    title: title.trim().slice(0, MAX_TITLE),
    resume,
    permissionMode: permissionMode as PermissionModeName | undefined
  }
}

const IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
export const MAX_IMAGES = 5
/** About 5 MB of image, counted in base64 characters. */
export const MAX_IMAGE_BASE64 = 7_000_000

/** Throws a message fit to show to the user when the images of a message cannot be sent. */
export function checkImages(images: unknown): ImageAttachment[] {
  if (images === undefined) return []
  if (!Array.isArray(images)) throw new Error('The images of this message could not be read.')
  if (images.length > MAX_IMAGES) throw new Error(`At most ${MAX_IMAGES} images per message.`)
  for (const image of images as Partial<ImageAttachment>[]) {
    if (typeof image?.mediaType !== 'string' || typeof image.base64 !== 'string') {
      throw new Error('The images of this message could not be read.')
    }
    if (!IMAGE_TYPES.includes(image.mediaType)) {
      throw new Error(`Images of type ${image.mediaType} cannot be sent.`)
    }
    if (image.base64.length > MAX_IMAGE_BASE64) throw new Error('An image is larger than 5 MB.')
  }
  return images as ImageAttachment[]
}
