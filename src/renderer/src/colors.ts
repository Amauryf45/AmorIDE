// The colour of each task. Pure functions: no React, no IPC.

/**
 * The colours offered for a task. Strong, never pastel, and told apart in
 * lightness as well as hue. Amber is left out: it means "needs you".
 */
export const PALETTE: readonly { name: string; hex: string }[] = [
  { name: 'Blue', hex: '#2f5bff' },
  { name: 'Violet', hex: '#8b3dff' },
  { name: 'Teal', hex: '#00a88f' },
  { name: 'Pink', hex: '#f0308a' },
  { name: 'Lime', hex: '#5faf00' },
  { name: 'Red', hex: '#e5383b' },
  { name: 'Cyan', hex: '#0098d4' },
  { name: 'Orange', hex: '#ff5a1f' },
  { name: 'Magenta', hex: '#c026d3' }
]

/** The colour a task has until I choose one: always the same for the same id. */
export function defaultColor(taskId: string): string {
  let hash = 0
  for (const char of taskId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return PALETTE[hash % PALETTE.length].hex
}

/** The colour of a task: the one I chose, else its default. */
export function colorOf(taskId: string, chosen: Record<string, string>): string {
  return chosen[taskId] ?? defaultColor(taskId)
}

/** True when a colour is one of the palette's. */
export function inPalette(hex: string): boolean {
  return PALETTE.some((entry) => entry.hex === hex.toLowerCase())
}
