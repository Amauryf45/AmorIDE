import { describe, expect, it } from 'vitest'
import { isTerminalToggle } from './shortcuts'

type Press = Parameters<typeof isTerminalToggle>[0]

const press = (key: string, code: string, mods: { meta?: boolean; alt?: boolean } = {}): Press => ({
  ctrlKey: true,
  metaKey: mods.meta ?? false,
  altKey: mods.alt ?? false,
  key,
  code
})

describe('⌃` for the terminals', () => {
  it('works on a US keyboard', () => {
    expect(isTerminalToggle(press('`', 'Backquote'))).toBe(true)
  })

  it('works on a French Mac keyboard, where the backtick key is a dead key', () => {
    expect(isTerminalToggle(press('Dead', 'Backslash'))).toBe(true)
  })

  it('needs Control alone', () => {
    expect(isTerminalToggle({ ...press('`', 'Backquote'), ctrlKey: false })).toBe(false)
    expect(isTerminalToggle(press('`', 'Backquote', { meta: true }))).toBe(false)
    expect(isTerminalToggle(press('`', 'Backquote', { alt: true }))).toBe(false)
  })

  it('leaves the other dead keys alone', () => {
    expect(isTerminalToggle(press('Dead', 'BracketLeft'))).toBe(false)
  })
})
