// An app opened from the Dock gets the system's bare PATH
// (/usr/bin:/bin:/usr/sbin:/sbin), not the one my shell builds. Claude's
// commands in a thread then miss npm, brew and the rest. This asks my login
// shell for its PATH once, at start, and puts it in front of the app's own.

import { execFile } from 'node:child_process'

const MARK = '__AMORIDE_PATH__'
/** Where tools usually are on a Mac, when the shell cannot be asked. */
const USUAL = ['/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin']

/** The PATH my login shell sets, or undefined when it cannot say in time. */
function askShell(): Promise<string | undefined> {
  const shell = process.env.SHELL || '/bin/zsh'
  return new Promise((done) => {
    // Interactive and login, as a terminal starts: the PATH set in .zprofile or .zshrc is there.
    execFile(
      shell,
      ['-ilc', `printf '${MARK}%s${MARK}' "$PATH"`],
      { timeout: 5000, env: { ...process.env, DISABLE_AUTO_UPDATE: 'true' } },
      (error, stdout) => {
        const found = new RegExp(`${MARK}(.*?)${MARK}`).exec(stdout ?? '')
        done(error && !found ? undefined : found?.[1])
      }
    )
  })
}

/** Every folder of both, in order, each once: mine first, then what the app had. */
export function mergePaths(first: string, then: string): string {
  return [...new Set([...first.split(':'), ...then.split(':')].filter(Boolean))].join(':')
}

let ready: Promise<void> | undefined

/** Puts my shell's PATH in the app's environment. Started once; awaited before Claude Code runs. */
export function loginPathReady(): Promise<void> {
  ready ??= askShell().then((path) => {
    process.env.PATH = mergePaths(path ?? USUAL.join(':'), process.env.PATH ?? '')
  })
  return ready
}
