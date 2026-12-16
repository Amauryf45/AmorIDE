// "@" in the message box: the file being named at the cursor, the files of the
// thread's folder that fit it, and the text once one is chosen. Pure: no React, no IPC.

/** The "@word" right before the cursor: where it starts, and what is typed after "@". */
export function mentionAt(
  text: string,
  caret: number
): { start: number; query: string } | undefined {
  const before = text.slice(0, caret)
  const match = /(^|\s)@([^\s@]*)$/.exec(before)
  if (!match) return undefined
  return { start: before.length - match[2].length - 1, query: match[2] }
}

/** True when the letters of `query` appear in `text` in order. */
function inOrder(text: string, query: string): boolean {
  let at = 0
  for (const letter of query) {
    at = text.indexOf(letter, at)
    if (at === -1) return false
    at++
  }
  return true
}

/**
 * The files that fit what is typed, best first: a name that starts with it,
 * a name that holds it, a path that holds it, then a path that has its letters
 * in order. Shorter paths first among equals.
 */
export function matchFiles(files: string[], query: string, max = 8): string[] {
  const wanted = query.toLowerCase()
  const rank = (path: string): number => {
    const lower = path.toLowerCase()
    const name = lower.slice(lower.lastIndexOf('/') + 1)
    if (!wanted) return 0
    if (name.startsWith(wanted)) return 0
    if (name.includes(wanted)) return 1
    if (lower.includes(wanted)) return 2
    if (inOrder(lower, wanted)) return 3
    return -1
  }
  return files
    .map((path) => ({ path, rank: rank(path) }))
    .filter((entry) => entry.rank >= 0)
    .sort(
      (a, b) => a.rank - b.rank || a.path.length - b.path.length || a.path.localeCompare(b.path)
    )
    .slice(0, max)
    .map((entry) => entry.path)
}

/** The text with the "@word" replaced by the chosen file, and where the cursor goes after it. */
export function insertMention(
  text: string,
  mention: { start: number },
  caret: number,
  path: string
): { text: string; caret: number } {
  const inserted = `@${path} `
  return {
    text: text.slice(0, mention.start) + inserted + text.slice(caret).replace(/^\s/, ''),
    caret: mention.start + inserted.length
  }
}

/** The id of one row of the "@" menu, so the message box can name the highlighted one. */
export const mentionOptionId = (menuId: string, index: number): string => `${menuId}-${index}`
