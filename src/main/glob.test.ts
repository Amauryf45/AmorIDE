import { describe, expect, it } from 'vitest'
import { globToRegExp } from './glob'

describe('a glob', () => {
  it('keeps * and ? inside one folder', () => {
    expect(globToRegExp('*.md').test('a.md')).toBe(true)
    expect(globToRegExp('*.md').test('x/a.md')).toBe(false)
    expect(globToRegExp('T??.md').test('T01.md')).toBe(true)
  })

  it('crosses folders with **/, none included', () => {
    expect(globToRegExp('**/T*.md').test('T1.md')).toBe(true)
    expect(globToRegExp('**/T*.md').test('DONE/T1.md')).toBe(true)
    expect(globToRegExp('src/**').test('src/a/b.ts')).toBe(true)
  })

  it('takes one of several with braces, and dots literally', () => {
    expect(globToRegExp('{plan,spec}.md').test('spec.md')).toBe(true)
    expect(globToRegExp('{plan,spec}.md').test('readme.md')).toBe(false)
    expect(globToRegExp('a.md').test('axmd')).toBe(false)
  })
})
