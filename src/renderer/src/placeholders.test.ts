import { describe, expect, it } from 'vitest'
import { fillPlaceholders, placeholdersIn } from './placeholders'

describe('placeholders in a command', () => {
  it('are the upper-case words in angle brackets, each once', () => {
    expect(placeholdersIn('curl -H "Bearer <API_TOKEN>" <URL>/x?t=<API_TOKEN>')).toEqual([
      'API_TOKEN',
      'URL'
    ])
    expect(placeholdersIn('cat <file> | grep a')).toEqual([])
  })

  it('are filled with their values, the rest left as it is', () => {
    expect(fillPlaceholders('echo <A> <B> <A>', { A: '1' })).toBe('echo 1 <B> 1')
  })
})
