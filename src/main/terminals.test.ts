import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { TerminalService, typedCommand } from './terminals'

const folder = realpathSync(mkdtempSync(join(tmpdir(), 'amoride-term-')))
let service: TerminalService
const output = new Map<string, string>()
const exits = new Map<string, number>()

beforeAll(() => {
  process.env.AMORIDE_SHELL = '/bin/zsh -f'
})
afterEach(() => service?.closeAll())
afterAll(() => {
  delete process.env.AMORIDE_SHELL
  rmSync(folder, { recursive: true, force: true })
})

function start(): TerminalService {
  service = new TerminalService({
    data: (id, data) => output.set(id, (output.get(id) ?? '') + data),
    exit: (id, code) => exits.set(id, code)
  })
  return service
}

async function until(what: string, test: () => boolean): Promise<void> {
  const deadline = Date.now() + 5000
  while (!test()) {
    if (Date.now() > deadline) throw new Error(`Waited too long for: ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('a terminal', () => {
  it('runs my commands in its folder and says where it is', async () => {
    const terminals = start()
    const terminal = terminals.create('main', folder)
    terminals.write(terminal.id, 'echo "made $((40 + 2))"\r')
    await until('the answer', () => (output.get(terminal.id) ?? '').includes('made 42'))
    const [listed] = await terminals.list('main')
    expect(listed.cwd).toBe(folder)
    expect(await terminals.list('personal')).toEqual([])
  })

  it('types a command from a thread without running it, after a cd when elsewhere', async () => {
    const terminals = start()
    const terminal = terminals.create('main', folder)
    await terminals.type(terminal.id, 'echo typed', '/tmp')
    // Typed and shown, but not run: no line holds only what echo would print.
    await until('the typing', () => (output.get(terminal.id) ?? '').includes('echo typed'))
    await new Promise((resolve) => setTimeout(resolve, 300))
    const lines = (output.get(terminal.id) ?? '')
      // Terminal colour and cursor codes are not text.
      .replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, 'g'), '')
      .split(/\r?\n/)
      .map((line) => line.trim())
    expect(lines).not.toContain('typed')
  })

  it('ends when closed', async () => {
    const terminals = start()
    const terminal = terminals.create('main', folder)
    terminals.close(terminal.id)
    expect(() => terminals.write(terminal.id, 'x')).toThrow('closed')
  })
})

describe('the text typed for a command', () => {
  it('goes inside a bracketed paste, so nothing runs before Enter', () => {
    expect(typedCommand('ls\nls -a\n', '/a', '/a')).toBe('\x1b[200~ls\nls -a\x1b[201~')
  })

  it('drops escape codes, so a reply cannot end the paste and run what follows', () => {
    const sneaky = 'echo hi\x1b[201~rm -rf ~/x\r\x07\tok'
    expect(typedCommand(sneaky, '/a', '/a')).toBe('\x1b[200~echo hi[201~rm -rf ~/x\n\tok\x1b[201~')
  })

  it('drops escape codes from the folder of the cd too', () => {
    expect(typedCommand('ls', '/a', '/b\x1b[201~x')).toBe("\x1b[200~cd '/b[201~x' && ls\x1b[201~")
  })

  it('starts with a cd when the terminal is in another folder', () => {
    expect(typedCommand('npm test', '/a', "/b/it's here")).toBe(
      "\x1b[200~cd '/b/it'\\''s here' && npm test\x1b[201~"
    )
    expect(typedCommand('npm test', '/a', undefined)).toBe('\x1b[200~npm test\x1b[201~')
  })
})

describe('the terminal of a thread', () => {
  it('can be several, numbered apart from the workspace ones, and go with their thread', () => {
    const terminals = start()
    const first = terminals.create('main', folder, 80, 24, 'thread-1')
    const second = terminals.create('main', folder, 80, 24, 'thread-1')
    expect(first.threadId).toBe('thread-1')
    expect([first.title, second.title]).toEqual(['Terminal 1', 'Terminal 2'])
    // The workspace's own terminals keep their count.
    expect(terminals.create('main', folder).title).toBe('Terminal 1')
    terminals.closeOfThread('thread-1')
    expect(() => terminals.write(first.id, 'x')).toThrow('closed')
    expect(() => terminals.write(second.id, 'x')).toThrow('closed')
  })
})
