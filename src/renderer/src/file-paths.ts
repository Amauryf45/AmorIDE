// Telling a file path in a piece of text Claude wrote. Pure: no React, no IPC.

/** "src/a.ts", "./a.md", "/abs/b.json", with ":12" for a line. A name with no folder needs an extension. */
const PATH = /^((?:\.{1,2}\/|\/|~\/)?(?:[\w@.+-]+\/)*[\w@.+-]+)(?::(\d+))?$/

/** The path and line in a piece of text, when it looks like a file path. */
export function pathIn(text: string): { path: string; line?: number } | undefined {
  const value = text.trim()
  if (value.length > 300 || value.includes('://')) return undefined
  const match = PATH.exec(value)
  if (!match) return undefined
  const path = match[1]
  const name = path.slice(path.lastIndexOf('/') + 1)
  // A bare word ("README" or "npm") is too likely not a file; a dotted name or a folder is.
  if (!path.includes('/') && !/\.[A-Za-z0-9]+$/.test(name)) return undefined
  if (/^\.+$/.test(name)) return undefined
  return { path, line: match[2] ? Number(match[2]) : undefined }
}
