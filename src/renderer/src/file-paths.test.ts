import { describe, expect, it } from 'vitest'
import { pathIn } from './file-paths'

describe('a file path in what Claude wrote', () => {
  it('is found with a folder or an extension, and its line', () => {
    expect(pathIn('src/main/files.ts')).toEqual({ path: 'src/main/files.ts', line: undefined })
    expect(pathIn('src/main/files.ts:42')).toEqual({ path: 'src/main/files.ts', line: 42 })
    expect(pathIn('README.md')).toEqual({ path: 'README.md', line: undefined })
    expect(pathIn('/Users/me/notes/plan.md')).toEqual({
      path: '/Users/me/notes/plan.md',
      line: undefined
    })
    expect(pathIn('./docs')).toEqual({ path: './docs', line: undefined })
  })

  it('is not a bare word, a command, a web address or a sentence', () => {
    expect(pathIn('npm')).toBeUndefined()
    expect(pathIn('npm run check')).toBeUndefined()
    expect(pathIn('https://example.com/a.md')).toBeUndefined()
    expect(pathIn('..')).toBeUndefined()
    expect(pathIn('useApp()')).toBeUndefined()
  })
})
