// Placeholders in a command Claude gives: `<KEY>`, upper case, as the second brain's rule asks.
// Pure: no React, no IPC.

/** `<KEY>`-style placeholders in a command, each once, in order. */
export function placeholdersIn(command: string): string[] {
  return [...new Set([...command.matchAll(/<([A-Z][A-Z0-9_]*)>/g)].map((match) => match[1]))]
}

/** Fills placeholders: each `<KEY>` becomes its value. */
export function fillPlaceholders(command: string, values: Record<string, string>): string {
  return command.replace(/<([A-Z][A-Z0-9_]*)>/g, (whole, key: string) => values[key] ?? whole)
}
