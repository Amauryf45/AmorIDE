import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FileService, MAX_VIEW_BYTES, linePattern, parseGrep, pathspecs } from './files'
import { PLAIN_SEARCH } from '../shared/types'

const made: string[] = []
afterEach(() => {
  for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true })
})

/** A folder of its own for one test. */
function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'amoride-files-'))
  made.push(dir)
  return dir
}

/** A small git repository: a tracked file, an untracked one, and what .gitignore leaves out. */
function repo(): string {
  const root = folder()
  execFileSync('git', ['init', '-q'], { cwd: root })
  writeFileSync(join(root, '.gitignore'), 'build/\n*.log\n')
  mkdirSync(join(root, 'src'))
  writeFileSync(join(root, 'src', 'main.ts'), 'export const Greeting = "hello"\n')
  writeFileSync(join(root, 'notes.md'), '# Notes\n\nSay HELLO to the team.\n')
  mkdirSync(join(root, 'build'))
  writeFileSync(join(root, 'build', 'out.js'), 'hello from the build\n')
  writeFileSync(join(root, 'debug.log'), 'hello in a log\n')
  execFileSync('git', ['add', 'src/main.ts', '.gitignore'], { cwd: root })
  return root
}

const service = (...roots: string[]): FileService =>
  new FileService(
    () => roots,
    () => undefined
  )

describe('the files of a folder', () => {
  it('lists folders first, then files, leaving out what git ignores', async () => {
    const root = repo()
    const names = (await service(root).list(root)).map((entry) => `${entry.kind}:${entry.name}`)
    expect(names).toEqual(['dir:src', 'file:.gitignore', 'file:notes.md'])
  })

  it('lists everything but .git in a folder that is no repository', async () => {
    const root = folder()
    mkdirSync(join(root, 'build'))
    writeFileSync(join(root, 'a.txt'), 'a')
    const names = (await service(root).list(root)).map((entry) => entry.name)
    expect(names).toEqual(['build', 'a.txt'])
  })

  it('reads text, and says when a file is binary or too large to show', async () => {
    const root = folder()
    writeFileSync(join(root, 'a.txt'), 'some text')
    writeFileSync(join(root, 'b.bin'), Buffer.from([1, 2, 0, 3]))
    writeFileSync(join(root, 'c.txt'), Buffer.alloc(MAX_VIEW_BYTES + 1, 97))
    const files = service(root)
    expect(await files.read(join(root, 'a.txt'))).toEqual({
      kind: 'text',
      text: 'some text',
      size: 9
    })
    expect((await files.read(join(root, 'b.bin'))).kind).toBe('binary')
    expect((await files.read(join(root, 'c.txt'))).kind).toBe('too-large')
  })

  it('refuses what is outside its folders, even through a link', async () => {
    const root = folder()
    const elsewhere = folder()
    writeFileSync(join(elsewhere, 'secret.txt'), 'no')
    symlinkSync(join(elsewhere, 'secret.txt'), join(root, 'link.txt'))
    const files = service(root)
    await expect(files.read(join(elsewhere, 'secret.txt'))).rejects.toThrow('not in a folder')
    await expect(files.read(join(root, 'link.txt'))).rejects.toThrow('not in a folder')
    await expect(files.read('relative.txt')).rejects.toThrow('full path')
  })

  it('tells which paths are files of the workspace', async () => {
    const root = repo()
    const found = await service(root).existing(
      ['src/main.ts', join(root, 'notes.md'), 'src', 'missing.ts', '/etc/hosts'],
      root
    )
    expect(found).toEqual(['src/main.ts', join(root, 'notes.md')])
  })
})

describe('searching files', () => {
  it('finds a word in tracked and untracked files, ignoring case and what git ignores', async () => {
    const root = repo()
    const { hits, more } = await service(root).search(root, 'hello')
    expect(more).toBe(false)
    expect(hits.map((hit) => `${hit.file}:${hit.line}`).sort()).toEqual([
      'notes.md:3',
      'src/main.ts:1'
    ])
  })

  it("never runs a program a repo's git settings name", async () => {
    const root = repo()
    const proof = join(root, 'ran.txt')
    const script = join(root, 'monitor.sh')
    writeFileSync(script, `#!/bin/sh\ntouch '${proof}'\n`, { mode: 0o755 })
    execFileSync('git', ['config', 'core.fsmonitor', script], { cwd: root })
    const files = service(root)
    await files.search(root, 'hello')
    await files.list(root)
    await files.allFiles(root)
    expect(existsSync(proof)).toBe(false)
  })

  it('walks a folder that is no repository', async () => {
    const root = folder()
    writeFileSync(join(root, 'a.txt'), 'one\nTwo hello\n')
    const { hits } = await service(root).search(root, 'HELLO')
    expect(hits).toEqual([{ file: 'a.txt', line: 2, text: 'Two hello' }])
  })

  it('takes the VS Code options: case, whole word, regex', async () => {
    const root = repo()
    const files = service(root)
    const found = async (query: string, options: Partial<typeof PLAIN_SEARCH>): Promise<string[]> =>
      (await files.search(root, query, { ...PLAIN_SEARCH, ...options })).hits
        .map((hit) => `${hit.file}:${hit.line}`)
        .sort()
    expect(await found('HELLO', { matchCase: true })).toEqual(['notes.md:3'])
    expect(await found('Greet', { wholeWord: true })).toEqual([])
    expect(await found('Greeting', { wholeWord: true })).toEqual(['src/main.ts:1'])
    expect(await found('^# N.tes$', { regex: true })).toEqual(['notes.md:1'])
    await expect(files.search(root, '(', { ...PLAIN_SEARCH, regex: true })).rejects.toThrow(
      'not a valid regular expression'
    )
  })

  it('filters the files to include and exclude, as VS Code reads the globs', async () => {
    const root = repo()
    const files = service(root)
    const found = async (include: string, exclude: string): Promise<string[]> =>
      (await files.search(root, 'hello', { ...PLAIN_SEARCH, include, exclude })).hits
        .map((hit) => hit.file)
        .sort()
    expect(await found('*.ts', '')).toEqual(['src/main.ts'])
    expect(await found('src', '')).toEqual(['src/main.ts'])
    expect(await found('', '*.md')).toEqual(['src/main.ts'])
    expect(await found('*.ts, *.md', 'src/')).toEqual(['notes.md'])
    expect(await found('!*.md', '')).toEqual(['src/main.ts'])
  })

  it('filters the same way in a folder that is no repository', async () => {
    const root = folder()
    mkdirSync(join(root, 'docs', 'deep'), { recursive: true })
    writeFileSync(join(root, 'docs', 'deep', 'a.md'), 'Word here\n')
    writeFileSync(join(root, 'b.txt'), 'a word inside\nwordy\n')
    const files = service(root)
    const found = async (query: string, options: Partial<typeof PLAIN_SEARCH>): Promise<string[]> =>
      (await files.search(root, query, { ...PLAIN_SEARCH, ...options })).hits
        .map((hit) => `${hit.file}:${hit.line}`)
        .sort()
    expect(await found('word', { include: 'docs' })).toEqual(['docs/deep/a.md:1'])
    expect(await found('word', { exclude: '*.md', wholeWord: true })).toEqual(['b.txt:1'])
    expect(await found('Word', { matchCase: true })).toEqual(['docs/deep/a.md:1'])
  })

  it('turns globs into git pathspecs', () => {
    expect(pathspecs([], [])).toEqual(['.'])
    expect(pathspecs(['*.ts', 'src/app'], ['node_modules'])).toEqual([
      ':(glob)**/*.ts',
      ':(glob)**/*.ts/**',
      ':(glob)src/app',
      ':(glob)src/app/**',
      ':(exclude,glob)**/node_modules',
      ':(exclude,glob)**/node_modules/**'
    ])
  })

  it('reads plain text as plain text', () => {
    expect(linePattern('a.b(c)', PLAIN_SEARCH).test('xa.b(c)y')).toBe(true)
    expect(linePattern('a.b', PLAIN_SEARCH).test('axb')).toBe(false)
  })

  it('reads what git grep gives', () => {
    expect(parseGrep('a.ts\u00002\u0000const x = 1\nb.md\u000010\u0000# Title\n')).toEqual({
      hits: [
        { file: 'a.ts', line: 2, text: 'const x = 1' },
        { file: 'b.md', line: 10, text: '# Title' }
      ],
      more: false
    })
  })

  it('lists every file for @ mentions, without what git ignores', async () => {
    const root = repo()
    expect(await service(root).allFiles(root)).toEqual(['.gitignore', 'notes.md', 'src/main.ts'])
  })
})
