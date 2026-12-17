// Terminals: my own shell in a pseudo-terminal, several per workspace. The
// window shows them and sends my keys; this side runs them. A terminal knows
// the folder it is in, asked of the system, so a command sent from a thread
// can go to the right place. Nothing typed is kept or logged here.

import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { spawn as spawnPty, type IPty } from 'node-pty'
import type { TerminalInfo } from '../shared/types'

/** Bracketed paste: a shell that knows it takes what is inside as typed text, never as Enter. */
const PASTE_START = '\x1b[200~'
const PASTE_END = '\x1b[201~'

interface Terminal {
  id: string
  workspaceId: string
  threadId: string | null
  pty: IPty
  /** The folder it started in, until the system says where it is now. */
  cwd: string
  title: string
}

export interface TerminalSink {
  data: (id: string, data: string) => void
  exit: (id: string, code: number) => void
}

/** The shell to run: AMORIDE_SHELL (tests), else mine, as a login shell so my PATH and aliases are there. */
function shellCommand(): { file: string; args: string[] } {
  const forced = process.env.AMORIDE_SHELL
  if (forced) {
    const [file, ...args] = forced.split(' ')
    return { file, args }
  }
  return { file: process.env.SHELL || '/bin/zsh', args: ['-l'] }
}

/** The environment of a terminal: mine, without what tells programs they run inside this app's tools. */
function terminalEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined) env[key] = value
  for (const key of [
    'ELECTRON_RUN_AS_NODE',
    'CLAUDECODE',
    'CLAUDE_CODE_ENTRYPOINT',
    'AMORIDE_SHELL'
  ])
    delete env[key]
  env.TERM = 'xterm-256color'
  env.COLORTERM = 'truecolor'
  env.TERM_PROGRAM = 'AmorIDE'
  return env
}

/** The folder a process is in, asked of the system. Undefined when it cannot say. */
export function cwdOfProcess(pid: number): Promise<string | undefined> {
  return new Promise((done) => {
    execFile('/usr/sbin/lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], (error, stdout) => {
      if (error) return done(undefined)
      const line = stdout.split('\n').find((entry) => entry.startsWith('n'))
      done(line ? line.slice(1) : undefined)
    })
  })
}

/** The text without control characters (escape codes among them), newlines and tabs kept. */
export function withoutControls(text: string): string {
  return [...text]
    .filter((char) => {
      const code = char.charCodeAt(0)
      return code === 9 || code === 10 || (code >= 32 && code !== 127 && (code < 128 || code > 159))
    })
    .join('')
}

/**
 * The text to type for a command sent from a thread: with a `cd` first when
 * the terminal is in another folder, inside a bracketed paste so nothing runs
 * until I press Enter, even when it has several lines.
 */
export function typedCommand(
  command: string,
  from: string | undefined,
  to: string | undefined
): string {
  // Control characters are dropped, newlines and tabs kept: an escape code in a
  // reply could otherwise end the paste early and run what follows at once.
  const text = withoutControls(command.replace(/\r\n?/g, '\n')).replace(/\n+$/, '')
  const quote = (path: string): string => `'${path.replace(/'/g, `'\\''`)}'`
  const withCd = to && from !== to ? `cd ${quote(to)} && ${text}` : text
  // Cleaned whole: a folder name can hold control characters too.
  return PASTE_START + withoutControls(withCd) + PASTE_END
}

export class TerminalService {
  private terminals = new Map<string, Terminal>()

  constructor(private readonly sink: TerminalSink) {}

  /**
   * Starts a terminal in a workspace, in `cwd` (my home folder when none is
   * given). With a thread, it is one of that thread's own.
   */
  create(
    workspaceId: string,
    cwd: string | undefined,
    cols = 100,
    rows = 30,
    threadId: string | null = null
  ): TerminalInfo {
    const { file, args } = shellCommand()
    // A folder removed since (a terminal brought back after a restart, say) gives way to my home.
    const folder = cwd && existsSync(cwd) ? cwd : homedir()
    const pty = spawnPty(file, args, {
      name: 'xterm-256color',
      cwd: folder,
      cols,
      rows,
      env: terminalEnv()
    })
    const id = randomUUID()
    // Numbered apart: the workspace's own, and each thread's.
    const count = [...this.terminals.values()].filter(
      (t) => t.workspaceId === workspaceId && t.threadId === threadId
    ).length
    const terminal: Terminal = {
      id,
      workspaceId,
      threadId,
      pty,
      cwd: folder,
      title: `Terminal ${count + 1}`
    }
    this.terminals.set(id, terminal)
    pty.onData((data) => this.sink.data(id, data))
    pty.onExit(({ exitCode }) => {
      this.terminals.delete(id)
      this.sink.exit(id, exitCode)
    })
    return this.info(terminal)
  }

  private info(terminal: Terminal): TerminalInfo {
    return {
      id: terminal.id,
      workspaceId: terminal.workspaceId,
      threadId: terminal.threadId,
      title: terminal.title,
      cwd: terminal.cwd
    }
  }

  private must(id: string): Terminal {
    const terminal = this.terminals.get(id)
    if (!terminal) throw new Error('This terminal is closed.')
    return terminal
  }

  /** The terminals of a workspace, each with the folder its shell is in now. */
  async list(workspaceId: string): Promise<TerminalInfo[]> {
    const mine = [...this.terminals.values()].filter((t) => t.workspaceId === workspaceId)
    await Promise.all(
      mine.map(async (terminal) => {
        terminal.cwd = (await cwdOfProcess(terminal.pty.pid)) ?? terminal.cwd
      })
    )
    return mine.map((terminal) => this.info(terminal))
  }

  /** My keys, as the window got them. */
  write(id: string, data: string): void {
    this.must(id).pty.write(data)
  }

  resize(id: string, cols: number, rows: number): void {
    this.must(id).pty.resize(Math.max(2, cols), Math.max(1, rows))
  }

  /**
   * Types a command from a thread into a terminal, without running it: with a
   * `cd` to `folder` first when the shell is elsewhere.
   */
  async type(id: string, command: string, folder: string | undefined): Promise<void> {
    const terminal = this.must(id)
    const now = (await cwdOfProcess(terminal.pty.pid)) ?? terminal.cwd
    terminal.cwd = now
    terminal.pty.write(typedCommand(command, now, folder))
  }

  close(id: string): void {
    const terminal = this.terminals.get(id)
    if (!terminal) return
    this.terminals.delete(id)
    terminal.pty.kill()
  }

  /** The terminals of a workspace, by id. */
  ofWorkspace(workspaceId: string): string[] {
    return [...this.terminals.values()]
      .filter((t) => t.workspaceId === workspaceId)
      .map((t) => t.id)
  }

  /** Closes the terminals of a thread. */
  closeOfThread(threadId: string): void {
    for (const terminal of [...this.terminals.values()])
      if (terminal.threadId === threadId) this.close(terminal.id)
  }

  closeAll(): void {
    for (const id of [...this.terminals.keys()]) this.close(id)
  }
}
