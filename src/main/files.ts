// The files of the folders the app knows: listed lazily, read, searched and
// watched. Read only: nothing here writes a file. The window may only reach
// what is inside one of the allowed folders (its roots), checked on the real
// path so a link cannot lead outside.

import { spawn, type ChildProcess, type ChildProcessByStdio } from 'node:child_process'
import type { Readable, Writable } from 'node:stream'
import { watch, type FSWatcher } from 'node:fs'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { globToRegExp } from './glob'
import {
  PLAIN_SEARCH,
  type FileContent,
  type FileEntry,
  type SearchHit,
  type SearchOptions
} from '../shared/types'

/** Larger files are not shown: a viewer is not the place for them. */
export const MAX_VIEW_BYTES = 2_000_000
/** Search stops there: past that many, the query is not precise enough. */
export const MAX_HITS = 500
/** What `@` offers at most, and what a walk outside git looks at. */
export const MAX_FILES = 20_000
/** Never listed or searched, git or not. */
const ALWAYS_SKIPPED = new Set(['.git', '.DS_Store'])
/** Skipped by the walk used outside a git repository, where no .gitignore says so. */
const HEAVY = new Set(['node_modules', 'dist', 'out', 'build', 'target', '.venv', '__pycache__'])

const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare

interface GitResult {
  code: number | null
  stdout: string
}

/**
 * Settings that would let a repo's config run a program, turned off for every
 * git the app runs: the file monitor, hooks, a pager, external diff and text
 * conversion, and the program asked for credentials.
 */
const SAFE_GIT = [
  '--no-pager',
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.hooksPath=/dev/null',
  '-c',
  'core.pager=cat',
  '-c',
  'core.attributesFile=/dev/null',
  '-c',
  'diff.external=',
  '-c',
  'core.askPass=',
  '-c',
  'credential.helper=',
  '-c',
  'protocol.allow=never'
]

/**
 * Starts git in a folder. Every git the app runs goes through here: a repo's
 * own git settings never start a program, since a cloned repo is not trusted.
 */
function spawnGit(cwd: string, args: string[], stdin: 'pipe' | 'ignore'): ChildProcess {
  return spawn('git', [...SAFE_GIT, ...args], {
    cwd,
    stdio: [stdin, 'pipe', 'ignore'],
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_OPTIONAL_LOCKS: '0',
      GIT_TERMINAL_PROMPT: '0'
    }
  })
}

/** Runs git in a folder. A missing git, or a folder that is no repository, is a code other than 0. */
function git(cwd: string, args: string[], input?: string): Promise<GitResult> {
  return new Promise((done) => {
    const child = spawnGit(cwd, args, 'pipe') as ChildProcessByStdio<Writable, Readable, null>
    const chunks: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.on('error', () => done({ code: -1, stdout: '' }))
    child.on('close', (code) => done({ code, stdout: Buffer.concat(chunks).toString('utf8') }))
    child.stdin.end(input ?? '')
  })
}

/** True when `path` is `root` or inside it. Both are real, absolute paths. */
function inside(root: string, path: string): boolean {
  const rel = relative(root, path)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

export class FileService {
  private watchers = new Map<string, FSWatcher>()
  private pending = new Map<string, ReturnType<typeof setTimeout>>()

  /**
   * @param roots the folders the window may reach, asked again at each call
   * @param onChange called, a moment after the last change, with the root whose files changed
   */
  constructor(
    private readonly roots: () => string[],
    private readonly onChange: (root: string) => void
  ) {}

  /** The real path of `path`, when it lies inside an allowed folder. Throws otherwise. */
  async allowed(path: string): Promise<string> {
    if (!isAbsolute(path)) throw new Error('Give the file as a full path.')
    let real: string
    try {
      real = await realpath(path)
    } catch {
      throw new Error('This file does not exist (any more).')
    }
    for (const root of this.roots()) {
      const realRoot = await realpath(root).catch(() => undefined)
      if (realRoot && inside(realRoot, real)) return real
    }
    throw new Error('This file is not in a folder of this workspace.')
  }

  /** The folders and files of one folder: folders first, what git ignores left out. */
  async list(dir: string): Promise<FileEntry[]> {
    const real = await this.allowed(dir)
    const entries = (await readdir(real, { withFileTypes: true })).filter(
      (entry) => !ALWAYS_SKIPPED.has(entry.name)
    )
    const ignored = await this.ignoredIn(
      real,
      entries.map((entry) => entry.name)
    )
    return entries
      .filter((entry) => !ignored.has(entry.name))
      .map((entry): FileEntry => ({
        name: entry.name,
        path: join(dir, entry.name),
        kind: entry.isDirectory() ? 'dir' : 'file'
      }))
      .sort((a, b) => (a.kind === b.kind ? byName(a.name, b.name) : a.kind === 'dir' ? -1 : 1))
  }

  /** The names git ignores in a folder. Nothing when the folder is not in a repository. */
  private async ignoredIn(dir: string, names: string[]): Promise<Set<string>> {
    if (names.length === 0) return new Set()
    const result = await git(dir, ['check-ignore', '--stdin', '-z'], names.join('\0') + '\0')
    // 1: none is ignored; 128: not a repository, or no git at all.
    if (result.code !== 0) return new Set()
    return new Set(result.stdout.split('\0').filter(Boolean))
  }

  /** A file to show: its text, or why it is not shown. */
  async read(path: string): Promise<FileContent> {
    const real = await this.allowed(path)
    const info = await stat(real)
    if (info.isDirectory()) throw new Error('This is a folder, not a file.')
    if (info.size > MAX_VIEW_BYTES) return { kind: 'too-large', size: info.size }
    const bytes = await readFile(real)
    // A NUL byte in the first 8 KB: not text.
    if (bytes.subarray(0, 8000).includes(0)) return { kind: 'binary', size: info.size }
    return { kind: 'text', text: bytes.toString('utf8'), size: info.size }
  }

  /** Which of the given paths exist as files inside an allowed folder. Relative ones are taken from `cwd`. */
  async existing(paths: string[], cwd: string): Promise<string[]> {
    const found: string[] = []
    for (const path of paths.slice(0, 200)) {
      const full = isAbsolute(path) ? path : resolve(cwd, path)
      try {
        const real = await this.allowed(full)
        if ((await stat(real)).isFile()) found.push(path)
      } catch {
        // Not a file of this workspace: left as text.
      }
    }
    return found
  }

  /**
   * Every line of the files under `root` that holds `query`: ignoring case,
   * as plain text, in every file, unless the options say otherwise. What git
   * ignores is left out. Paths come back relative to `root`.
   */
  async search(
    root: string,
    query: string,
    options: SearchOptions = PLAIN_SEARCH
  ): Promise<{ hits: SearchHit[]; more: boolean }> {
    const real = await this.allowed(root)
    const wanted = query.trim()
    if (!wanted) return { hits: [], more: false }
    // A pattern that cannot be read says so, rather than finding nothing.
    const pattern = linePattern(wanted, options)
    const include = globsOf(options.include)
    const exclude = globsOf(options.exclude)
    // A newer search of the same folder makes this one useless: it stops.
    this.searches.get(real)?.()
    const result = await this.grep(real, [
      'grep',
      '--no-textconv',
      '--untracked',
      '--exclude-standard',
      '-n',
      '-I',
      ...(options.matchCase ? [] : ['-i']),
      ...(options.wholeWord ? ['-w'] : []),
      options.regex ? '-E' : '-F',
      '--no-color',
      '-z',
      '-e',
      wanted,
      '--',
      ...pathspecs(include, exclude)
    ])
    if (result.stopped) return { hits: result.hits, more: result.more }
    if (result.code === 0 || result.code === 1) return { hits: result.hits, more: result.more }
    // In a repository, git refused the pattern; elsewhere, walk the folder instead.
    if ((await git(real, ['rev-parse', '--is-inside-work-tree'])).code === 0)
      throw new Error('This pattern cannot be searched.')
    return this.walkSearch(real, pattern, include, exclude)
  }

  /** The search running in each folder, by a function that stops it. */
  private searches = new Map<string, () => void>()

  /**
   * git grep, read as it prints: it is stopped once MAX_HITS lines are found,
   * so a common word answers as fast as a rare one, and stopped by a newer
   * search of the same folder.
   */
  private grep(
    cwd: string,
    args: string[]
  ): Promise<{ code: number | null; hits: SearchHit[]; more: boolean; stopped: boolean }> {
    return new Promise((done) => {
      const child = spawnGit(cwd, args, 'ignore') as ChildProcessByStdio<null, Readable, null>
      const hits: SearchHit[] = []
      let rest = ''
      let more = false
      let stopped = false
      const stop = (): void => {
        stopped = true
        child.kill()
      }
      this.searches.set(cwd, stop)
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk: string) => {
        if (stopped) return
        const records = (rest + chunk).split('\n')
        rest = records.pop() ?? ''
        const read = parseGrep(records.join('\n'))
        hits.push(...read.hits.slice(0, MAX_HITS - hits.length))
        if (hits.length >= MAX_HITS) {
          more = true
          stop()
        }
      })
      child.on('error', () => done({ code: -1, hits, more, stopped }))
      child.on('close', (code) => {
        if (this.searches.get(cwd) === stop) this.searches.delete(cwd)
        if (!stopped && rest) hits.push(...parseGrep(rest).hits.slice(0, MAX_HITS - hits.length))
        done({ code, hits, more, stopped })
      })
    })
  }

  private async walkSearch(
    root: string,
    pattern: RegExp,
    include: string[],
    exclude: string[]
  ): Promise<{ hits: SearchHit[]; more: boolean }> {
    const included = include.map(globPattern)
    const excluded = exclude.map(globPattern)
    const hits: SearchHit[] = []
    for (const file of await walk(root)) {
      if (included.length > 0 && !included.some((glob) => glob.test(file))) continue
      if (excluded.some((glob) => glob.test(file))) continue
      const full = join(root, file)
      const info = await stat(full).catch(() => undefined)
      if (!info || info.size > MAX_VIEW_BYTES) continue
      const bytes = await readFile(full).catch(() => undefined)
      if (!bytes || bytes.subarray(0, 8000).includes(0)) continue
      const lines = bytes.toString('utf8').split('\n')
      for (let index = 0; index < lines.length; index++) {
        if (!pattern.test(lines[index])) continue
        hits.push({ file, line: index + 1, text: lines[index].slice(0, 400) })
        if (hits.length >= MAX_HITS) return { hits, more: true }
      }
    }
    return { hits, more: false }
  }

  /** Every file under `root`, relative to it, what git ignores left out. For `@` mentions. */
  async allFiles(root: string): Promise<string[]> {
    const real = await this.allowed(root)
    const result = await git(real, ['ls-files', '--cached', '--others', '--exclude-standard', '-z'])
    if (result.code === 0) {
      return result.stdout.split('\0').filter(Boolean).slice(0, MAX_FILES).sort(byName)
    }
    return (await walk(real)).sort(byName)
  }

  /** Follows the files under `root`, until `unwatch`. */
  watch(root: string): void {
    if (this.watchers.has(root)) return
    try {
      const watcher = watch(root, { recursive: true }, (_event, name) => {
        const file = typeof name === 'string' ? name : ''
        if (file.split(sep).some((part) => part === '.git')) return
        clearTimeout(this.pending.get(root))
        this.pending.set(
          root,
          setTimeout(() => this.onChange(root), 150)
        )
      })
      watcher.on('error', () => this.unwatch(root))
      this.watchers.set(root, watcher)
    } catch {
      // A folder that cannot be watched is still shown; it just does not follow changes.
    }
  }

  unwatch(root: string): void {
    this.watchers.get(root)?.close()
    this.watchers.delete(root)
    clearTimeout(this.pending.get(root))
    this.pending.delete(root)
  }

  close(): void {
    for (const root of [...this.watchers.keys()]) this.unwatch(root)
  }
}

/** The globs of a filter field: split on commas, blanks dropped. A leading `!` excludes. */
function globsOf(field: string): string[] {
  return field
    .split(',')
    .map((glob) => glob.trim().replace(/^\.\//, ''))
    .filter(Boolean)
}

/**
 * The globs as VS Code reads them: one without a `/` matches at any depth
 * (`*.ts`, `node_modules`), and a folder matches what is inside it.
 */
function anyDepth(glob: string): string[] {
  const rooted = glob.startsWith('/') ? glob.slice(1) : glob.includes('/') ? glob : `**/${glob}`
  const bare = rooted.replace(/\/+$/, '')
  return [bare, `${bare}/**`]
}

/** Git pathspecs for the include and exclude globs; `!glob` in include excludes too. */
export function pathspecs(include: string[], exclude: string[]): string[] {
  const kept = include.filter((glob) => !glob.startsWith('!'))
  const dropped = [...exclude, ...include.filter((g) => g.startsWith('!')).map((g) => g.slice(1))]
  return [
    // Glob magic, so `*.ts` and `src/**` mean what they mean in VS Code.
    ...(kept.length > 0 ? kept.flatMap(anyDepth).map((glob) => `:(glob)${glob}`) : ['.']),
    ...dropped.flatMap(anyDepth).map((glob) => `:(exclude,glob)${glob}`)
  ]
}

/** A glob as a test on a path relative to the folder, for the walk outside git. */
function globPattern(glob: string): RegExp {
  const [bare, inside] = anyDepth(glob.replace(/^!/, '')).map((one) => globToRegExp(one).source)
  return new RegExp(`${bare}|${inside}`)
}

/** What a line must hold, as a JavaScript pattern: for the walk outside git, and to check a regex. */
export function linePattern(query: string, options: SearchOptions): RegExp {
  let source = options.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (options.wholeWord) source = `\\b(?:${source})\\b`
  try {
    return new RegExp(source, options.matchCase ? '' : 'i')
  } catch {
    throw new Error('This is not a valid regular expression.')
  }
}

/** git grep -n -z: "path\0line\0text\n". */
export function parseGrep(output: string): { hits: SearchHit[]; more: boolean } {
  const hits: SearchHit[] = []
  for (const record of output.split('\n')) {
    if (!record) continue
    const [file, line, ...rest] = record.split('\0')
    const number = Number(line)
    if (!file || !Number.isInteger(number)) continue
    hits.push({ file, line: number, text: rest.join('\0').slice(0, 400) })
    if (hits.length >= MAX_HITS) return { hits, more: true }
  }
  return { hits, more: false }
}

/** The files under a folder that is not a git repository, heavy folders skipped. */
async function walk(root: string): Promise<string[]> {
  const files: string[] = []
  const queue = ['']
  while (queue.length > 0 && files.length < MAX_FILES) {
    const dir = queue.shift()!
    const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (ALWAYS_SKIPPED.has(entry.name) || HEAVY.has(entry.name)) continue
      const rel = dir ? join(dir, entry.name) : entry.name
      if (entry.isDirectory()) queue.push(rel)
      else if (entry.isFile()) files.push(rel)
    }
  }
  return files.slice(0, MAX_FILES)
}
