import { describe, expect, it } from 'vitest'
import { mergePaths } from './shell-path'

describe('the PATH of the app', () => {
  it("puts my shell's folders first, then the app's, each once", () => {
    expect(mergePaths('/opt/homebrew/bin:/usr/bin', '/usr/bin:/bin')).toBe(
      '/opt/homebrew/bin:/usr/bin:/bin'
    )
    expect(mergePaths('', '/usr/bin')).toBe('/usr/bin')
  })
})
