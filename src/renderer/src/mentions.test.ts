import { describe, expect, it } from 'vitest'
import { insertMention, matchFiles, mentionAt } from './mentions'

describe('"@" in the message box', () => {
  it('finds the word being typed after "@", at the cursor only', () => {
    expect(mentionAt('look at @src/ma', 15)).toEqual({ start: 8, query: 'src/ma' })
    expect(mentionAt('@', 1)).toEqual({ start: 0, query: '' })
    expect(mentionAt('mail me@home', 12)).toBeUndefined()
    expect(mentionAt('@done then more', 15)).toBeUndefined()
  })

  it('ranks names that start with what is typed first, then names, paths and letters in order', () => {
    const files = [
      'docs/plan.md',
      'src/main/files.ts',
      'src/renderer/FilesView.tsx',
      'notes/profile.md'
    ]
    expect(matchFiles(files, 'files')).toEqual(['src/main/files.ts', 'src/renderer/FilesView.tsx'])
    expect(matchFiles(files, 'pl')).toEqual(['docs/plan.md', 'notes/profile.md'])
    expect(matchFiles(files, 'srcmain')).toEqual(['src/main/files.ts'])
    expect(matchFiles(files, '')).toEqual([
      'docs/plan.md',
      'notes/profile.md',
      'src/main/files.ts',
      'src/renderer/FilesView.tsx'
    ])
  })

  it('puts the chosen file in place of the word, with a space after it', () => {
    expect(insertMention('look at @fi please', { start: 8 }, 11, 'src/files.ts')).toEqual({
      text: 'look at @src/files.ts please',
      caret: 22
    })
  })
})
