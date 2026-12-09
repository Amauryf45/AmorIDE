import { describe, expect, it } from 'vitest'
import { MAX_IMAGE_BASE64, MAX_IMAGES, checkImages, checkStartOptions } from './validate'

const png = { mediaType: 'image/png', base64: 'AAAA' }

describe('checkImages', () => {
  it('accepts no images, and images within the limits', () => {
    expect(checkImages(undefined)).toEqual([])
    expect(checkImages([png, { mediaType: 'image/webp', base64: 'BBBB' }])).toHaveLength(2)
  })

  it('refuses too many images', () => {
    const many = Array.from({ length: MAX_IMAGES + 1 }, () => png)
    expect(() => checkImages(many)).toThrow('At most 5 images per message.')
  })

  it('refuses a type that is not an image Claude reads', () => {
    expect(() => checkImages([{ mediaType: 'image/svg+xml', base64: 'AAAA' }])).toThrow(
      'Images of type image/svg+xml cannot be sent.'
    )
  })

  it('refuses an image that is too large', () => {
    const large = { mediaType: 'image/png', base64: 'A'.repeat(MAX_IMAGE_BASE64 + 1) }
    expect(() => checkImages([large])).toThrow('An image is larger than 5 MB.')
  })

  it('refuses anything that is not a list of images', () => {
    expect(() => checkImages('nope')).toThrow('could not be read')
    expect(() => checkImages([null])).toThrow('could not be read')
    expect(() => checkImages([{ mediaType: 'image/png' }])).toThrow('could not be read')
  })
})

describe('checkStartOptions', () => {
  it('accepts a full path and a name, and trims both', () => {
    expect(checkStartOptions({ cwd: ' /work/demo ', title: ' Demo ' })).toEqual({
      cwd: '/work/demo',
      title: 'Demo',
      resume: undefined,
      permissionMode: undefined
    })
    expect(
      checkStartOptions({ cwd: '/work/demo', title: 'Demo', resume: 's1', permissionMode: 'plan' })
    ).toMatchObject({ resume: 's1', permissionMode: 'plan' })
  })

  it('cuts a name that is too long', () => {
    const options = checkStartOptions({ cwd: '/work/demo', title: 'x'.repeat(500) })
    expect(options.title).toHaveLength(200)
  })

  it('refuses a folder that is missing or not a full path', () => {
    expect(() => checkStartOptions({ title: 'Demo' })).toThrow('Choose a folder')
    expect(() => checkStartOptions({ cwd: 'demo', title: 'Demo' })).toThrow('Choose a folder')
    expect(() => checkStartOptions(null)).toThrow('Choose a folder')
  })

  it('refuses a thread without a name, a broken session id, and an unknown mode', () => {
    expect(() => checkStartOptions({ cwd: '/work/demo', title: '  ' })).toThrow('needs a name')
    expect(() => checkStartOptions({ cwd: '/work/demo', title: 'Demo', resume: 7 })).toThrow(
      'could not be read'
    )
    expect(() =>
      checkStartOptions({ cwd: '/work/demo', title: 'Demo', permissionMode: 'anything' })
    ).toThrow('not known')
  })
})
