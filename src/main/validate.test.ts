import { describe, expect, it } from 'vitest'
import {
  checkTicketUrl,
  MAX_IMAGE_BASE64,
  MAX_IMAGES,
  checkColor,
  checkDecision,
  checkFolder,
  checkImages,
  checkImport,
  checkNewThread,
  checkPosition,
  checkSessionIds,
  checkStartOptions,
  checkTaskId,
  checkText,
  checkTitle,
  checkWorkspace
} from './validate'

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

describe('checkDecision', () => {
  it('accepts a plain yes and a plain no', () => {
    expect(checkDecision({ allow: true })).toEqual({ allow: true })
    expect(checkDecision({ allow: false })).toEqual({ allow: false })
  })

  it('keeps the answers of a yes and the message of a no, and nothing else', () => {
    expect(
      checkDecision({ allow: true, answers: { 'Tea or coffee?': 'Tea' }, message: 'ignored' })
    ).toEqual({ allow: true, answers: { 'Tea or coffee?': 'Tea' } })
    expect(checkDecision({ allow: false, message: 'Not now.', answers: { a: 'b' } })).toEqual({
      allow: false,
      message: 'Not now.'
    })
  })

  it('cuts a text that is far too long', () => {
    const cut = checkDecision({ allow: false, message: 'x'.repeat(10_000) })
    expect(cut).toMatchObject({ allow: false })
    expect(cut.allow === false && cut.message).toHaveLength(4000)
  })

  it('refuses what is not an answer', () => {
    expect(() => checkDecision(null)).toThrow('could not be read')
    expect(() => checkDecision({ allow: 'yes' })).toThrow('could not be read')
    expect(() => checkDecision({ allow: false, message: 7 })).toThrow('could not be read')
    expect(() => checkDecision({ allow: true, answers: ['Tea'] })).toThrow('could not be read')
    expect(() => checkDecision({ allow: true, answers: { q: '' } })).toThrow('empty')
    expect(() => checkDecision({ allow: true, answers: { q: 3 } })).toThrow('empty')
  })

  it('keeps the mode to go on in, and refuses one it does not know', () => {
    expect(checkDecision({ allow: true, mode: 'acceptEdits' })).toEqual({
      allow: true,
      mode: 'acceptEdits'
    })
    expect(() => checkDecision({ allow: true, mode: 'anything' })).toThrow('not known')
    // A refusal changes no mode.
    expect(checkDecision({ allow: false, mode: 'acceptEdits' })).toEqual({ allow: false })
  })

  it('refuses more answers than Claude can ask questions', () => {
    const answers = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`q${i}`, 'a']))
    expect(() => checkDecision({ allow: true, answers })).toThrow('more answers than questions')
  })
})

describe('what the window names things by', () => {
  it('accepts a folder as a full path, or none', () => {
    expect(checkFolder(' /work/notes/tasks ')).toBe('/work/notes/tasks')
    expect(checkFolder(null)).toBeNull()
  })

  it('refuses a folder that is not a full path, or not a text', () => {
    expect(() => checkFolder('notes/tasks')).toThrow('full path')
    expect(() => checkFolder(7)).toThrow('could not be read')
    expect(() => checkFolder('')).toThrow('could not be read')
  })

  it('accepts a task id, or no task', () => {
    expect(checkTaskId(' DEMO-101 ')).toBe('DEMO-101')
    expect(checkTaskId(null)).toBeNull()
    expect(() => checkTaskId('   ')).toThrow('could not be read')
    expect(() => checkTaskId('x'.repeat(201))).toThrow('could not be read')
    expect(() => checkTaskId({ id: 'DEMO-101' })).toThrow('could not be read')
  })

  it('refuses a text that is empty or far too long', () => {
    expect(checkText('plan.md')).toBe('plan.md')
    expect(() => checkText('')).toThrow('could not be read')
    expect(() => checkText('x'.repeat(5000))).toThrow('could not be read')
  })
})

describe('workspaces named by the window', () => {
  const known = ['main', 'personal']

  it('must be ones that exist', () => {
    expect(checkWorkspace('personal', known)).toBe('personal')
    expect(() => checkWorkspace('other', known)).toThrow('This workspace does not exist.')
    expect(() => checkWorkspace(undefined, known)).toThrow('This workspace does not exist.')
  })

  it('come with a new thread, checked like the rest of it', () => {
    expect(
      checkNewThread({ workspaceId: 'personal', cwd: '/work/demo', title: 'Demo', extra: 1 }, known)
    ).toEqual({
      workspaceId: 'personal',
      cwd: '/work/demo',
      title: 'Demo',
      resume: undefined,
      permissionMode: undefined,
      taskId: null,
      stepId: null
    })
    expect(
      checkNewThread(
        { workspaceId: 'main', cwd: '/work/demo', title: 'Demo', taskId: ' DEMO-1 ' },
        known
      ).taskId
    ).toBe('DEMO-1')
    expect(() =>
      checkNewThread({ workspaceId: 'main', cwd: '/work/demo', title: 'Demo', taskId: 7 }, known)
    ).toThrow('could not be read')
    expect(() => checkNewThread({ cwd: '/work/demo', title: 'Demo' }, known)).toThrow(
      'This workspace does not exist.'
    )
    expect(() =>
      checkNewThread({ workspaceId: 'main', cwd: 'demo', title: 'Demo' }, known)
    ).toThrow('Choose a folder')
    expect(() => checkNewThread(null, known)).toThrow('This workspace does not exist.')
  })
})

describe('the name of a thread', () => {
  it('is trimmed, put on one line, and cut when far too long', () => {
    expect(checkTitle('  Dark   mode\n second try ')).toBe('Dark mode second try')
    expect(checkTitle('x'.repeat(500))).toHaveLength(200)
  })

  it('cannot be empty or something else than text', () => {
    expect(() => checkTitle('   ')).toThrow('The thread needs a name.')
    expect(() => checkTitle(undefined)).toThrow('The thread needs a name.')
  })
})

describe('a past session to put into a workspace', () => {
  const known = ['main', 'personal']

  it('is taken with its workspace, and a folder and a task when given', () => {
    expect(checkImport({ sessionId: 'abc-123', workspaceId: 'personal' }, known)).toEqual({
      sessionId: 'abc-123',
      workspaceId: 'personal',
      taskId: null
    })
    expect(
      checkImport(
        { sessionId: 'abc-123', workspaceId: 'main', dir: '/work/demo', taskId: ' DEMO-1 ' },
        known
      )
    ).toEqual({ sessionId: 'abc-123', workspaceId: 'main', dir: '/work/demo', taskId: 'DEMO-1' })
    // An empty folder box is no folder.
    expect(
      checkImport({ sessionId: 'abc', workspaceId: 'main', dir: '' }, known).dir
    ).toBeUndefined()
  })

  it('is refused for a workspace that does not exist, a folder that is not a full path, or nothing', () => {
    expect(() => checkImport({ sessionId: 'abc', workspaceId: 'nope' }, known)).toThrow(
      'workspace does not exist'
    )
    expect(() =>
      checkImport({ sessionId: 'abc', workspaceId: 'main', dir: 'demo' }, known)
    ).toThrow('full path')
    expect(() => checkImport(null, known)).toThrow()
  })

  it('is refused when its id could name a file somewhere else', () => {
    for (const id of ['../../etc/passwd', 'a/b', '', 'a b', 'x'.repeat(101), 7, null]) {
      expect(() => checkImport({ sessionId: id, workspaceId: 'main' }, known)).toThrow(
        'session could not be read'
      )
    }
  })
})

describe('sessions to hide, and a place in a conversation', () => {
  it('takes a list of session ids, and refuses none, too many, or something else', () => {
    expect(checkSessionIds(['a-1', 'b_2'])).toEqual(['a-1', 'b_2'])
    expect(() => checkSessionIds([])).toThrow()
    expect(() => checkSessionIds('a-1')).toThrow()
    expect(() => checkSessionIds(Array.from({ length: 5001 }, () => 'a'))).toThrow()
    expect(() => checkSessionIds(['ok', '../x'])).toThrow()
  })

  it('takes a position that is a whole number from zero up', () => {
    expect(checkPosition(0)).toBe(0)
    expect(checkPosition(400)).toBe(400)
    for (const bad of [-1, 1.5, '3', null, Number.NaN]) {
      expect(() => checkPosition(bad)).toThrow('place in the conversation')
    }
  })
})

describe('colours and steps sent by the window (R5)', () => {
  it('takes a colour as # and six hex digits, or null, and refuses anything else', () => {
    expect(checkColor('#2F5BFF')).toBe('#2f5bff')
    expect(checkColor(null)).toBeNull()
    for (const bad of ['2f5bff', '#fff', '#12345g', 'red', 7, undefined, 'url(x)']) {
      expect(() => checkColor(bad)).toThrow('colour could not be read')
    }
  })

  it('keeps the step of a new thread only when it has a task', () => {
    const known = ['main']
    expect(
      checkNewThread(
        { workspaceId: 'main', cwd: '/w', title: 'T', taskId: 'DEMO-1', stepId: 't1.2' },
        known
      ).stepId
    ).toBe('t1.2')
    expect(
      checkNewThread(
        { workspaceId: 'main', cwd: '/w', title: 'T', taskId: null, stepId: 't1.2' },
        known
      ).stepId
    ).toBeNull()
  })
})

describe('checkTicketUrl', () => {
  it('keeps a web address with {id} in it, and clears on empty', () => {
    expect(checkTicketUrl(' https://tickets.example.com/browse/{id} ')).toBe(
      'https://tickets.example.com/browse/{id}'
    )
    expect(checkTicketUrl('')).toBeNull()
    expect(checkTicketUrl(null)).toBeNull()
  })

  it('refuses an address that is not https, or has no {id}', () => {
    expect(() => checkTicketUrl('http://tickets.example.com/{id}')).toThrow('https://')
    expect(() => checkTicketUrl('https://tickets.example.com/browse')).toThrow('{id}')
    expect(() => checkTicketUrl(42)).toThrow()
  })
})
