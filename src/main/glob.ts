// Globs as tests on paths relative to a folder, with `/` between parts:
// `*` and `?` stay inside one part, `**/` crosses any number of folders
// (none included), and `{a,b}` is one or the other.

/** A glob as a test on a whole relative path. */
export function globToRegExp(glob: string): RegExp {
  let source = ''
  for (let index = 0; index < glob.length; index++) {
    const char = glob[index]
    if (glob.startsWith('**/', index)) {
      source += '(?:.*/)?'
      index += 2
    } else if (glob.startsWith('**', index)) {
      source += '.*'
      index += 1
    } else if (char === '*') source += '[^/]*'
    else if (char === '?') source += '[^/]'
    else if (char === '{') {
      const end = glob.indexOf('}', index)
      if (end === -1) source += '\\{'
      else {
        const options = glob.slice(index + 1, end).split(',')
        source += `(?:${options.map((option) => globToRegExp(option).source.slice(1, -1)).join('|')})`
        index = end
      }
    } else source += char.replace(/[.+^$()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${source}$`)
}
