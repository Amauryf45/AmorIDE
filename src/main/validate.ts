// Checks on what the window sends. The window shows Claude output and Markdown
// files, so the main process does not trust it to have checked anything.

import type { ImageAttachment } from '../shared/types'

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
