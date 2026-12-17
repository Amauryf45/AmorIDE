// What the window does with files: show one folder of the workspace, open its
// folders and files, search it, and follow its changes. The main process does
// the reading; this side only asks and keeps what came back.

import type { SearchOptions } from '../../shared/types'
import { reasonOf } from './actions'
import { filesOf, frontOf, setFiles, setFront, useApp } from './store'

const get = useApp.getState

/** The full path of a file named relative to a folder. */
export function joinPath(folder: string, name: string): string {
  if (name.startsWith('/')) return name
  const parts = `${folder.replace(/\/+$/, '')}/${name}`.split('/')
  const out: string[] = []
  for (const part of parts) {
    if (part === '..') out.pop()
    else if (part !== '.' && part !== '') out.push(part)
  }
  return `/${out.join('/')}`
}

/** The folder a file is in. */
export function folderOf(path: string): string {
  return path.slice(0, path.lastIndexOf('/')) || '/'
}

/** A path as shown under the folder in front: relative to it when inside it. */
export function shownPath(path: string, root: string | undefined): string {
  return root && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path
}

export async function loadRoots(): Promise<string[]> {
  const workspaceId = get().workspaceId
  const roots = await window.api.fileRoots(workspaceId)
  useApp.setState((s) => ({ fileRoots: { ...s.fileRoots, [workspaceId]: roots } }))
  return roots
}

/**
 * Shows the files of the workspace in front, on `root` when given (a thread's
 * folder, say), else on the folder shown last, else on the one used most.
 */
export async function showFiles(root?: string): Promise<void> {
  setFront({ view: 'files', thread: undefined })
  const roots = await loadRoots()
  const chosen = root ?? filesOf(get()).root ?? roots[0]
  if (chosen) await chooseRoot(chosen)
  // Folders and files kept from the last run are read when first shown.
  const { listings, contents } = get()
  const files = filesOf(get())
  for (const dir of files.expanded) if (!(dir in listings)) void loadDir(dir)
  for (const path of files.tabs) if (!(path in contents)) void loadFile(path)
}

export function showBoard(): void {
  setFront({ view: 'board' })
}

/** Shows another folder: its tree, its search. Open files stay open. */
export async function chooseRoot(root: string): Promise<void> {
  if (filesOf(get()).root !== root) setFiles({ root, expanded: [], query: '', results: undefined })
  await loadDir(root)
  void window.api.watchFiles(root).catch(() => undefined)
}

export async function addRoot(): Promise<void> {
  const before = new Set(get().fileRoots[get().workspaceId] ?? [])
  const roots = await window.api.addFileRoot(get().workspaceId)
  useApp.setState((s) => ({ fileRoots: { ...s.fileRoots, [s.workspaceId]: roots } }))
  const added = roots.find((root) => !before.has(root))
  if (added) await chooseRoot(added)
}

export async function loadDir(dir: string): Promise<void> {
  try {
    const entries = await window.api.listFolder(dir)
    useApp.setState((s) => ({ listings: { ...s.listings, [dir]: entries } }))
  } catch (error) {
    useApp.setState((s) => ({ listings: { ...s.listings, [dir]: { error: reasonOf(error) } } }))
  }
}

export function toggleDir(dir: string): void {
  const { expanded } = filesOf(get())
  if (expanded.includes(dir)) {
    setFiles({ expanded: expanded.filter((path) => path !== dir) })
    return
  }
  setFiles({ expanded: [...expanded, dir] })
  void loadDir(dir)
}

export async function loadFile(path: string): Promise<void> {
  try {
    const content = await window.api.readFile(path)
    useApp.setState((s) => ({ contents: { ...s.contents, [path]: content } }))
  } catch (error) {
    useApp.setState((s) => ({ contents: { ...s.contents, [path]: { error: reasonOf(error) } } }))
  }
}

/**
 * Opens a file in a tab, or brings its tab to the front. With a line, that
 * line comes into view; a Markdown file then shows its raw text, where lines are.
 */
export async function openFile(path: string, line?: number): Promise<void> {
  const files = filesOf(get())
  setFiles({
    tabs: files.tabs.includes(path) ? files.tabs : [...files.tabs, path],
    active: path,
    line: line ? { path, line } : undefined,
    raw: line && !files.raw.includes(path) ? [...files.raw, path] : files.raw
  })
  await loadFile(path)
}

export function closeTab(path: string): void {
  const { tabs, active } = filesOf(get())
  const index = tabs.indexOf(path)
  const left = tabs.filter((tab) => tab !== path)
  setFiles({
    tabs: left,
    active: active === path ? (left[Math.min(index, left.length - 1)] ?? undefined) : active
  })
}

export function toggleRaw(path: string): void {
  const { raw } = filesOf(get())
  setFiles({ raw: raw.includes(path) ? raw.filter((p) => p !== path) : [...raw, path] })
}

/** The line was brought into view: not again on the next render. */
export function lineShown(): void {
  setFiles({ line: undefined })
}

/** Counts the searches: only the last one started shows, even when an older one ends later. */
let searches = 0

export async function search(query: string): Promise<void> {
  const root = filesOf(get()).root
  const run = ++searches
  setFiles({ query })
  if (!root || !query.trim()) {
    setFiles({ results: undefined, searching: false })
    return
  }
  setFiles({ searching: true })
  try {
    const results = await window.api.searchFiles(root, query, filesOf(get()).options)
    // A newer search may have started meanwhile: only the last one shows.
    if (run === searches) setFiles({ results, searching: false })
  } catch (error) {
    if (run === searches)
      setFiles({ results: { hits: [], more: false, error: reasonOf(error) }, searching: false })
  }
}

/** Changes how the search reads what is typed, or which files it looks in, and searches again. */
export function setSearchOptions(change: Partial<SearchOptions>): void {
  const files = filesOf(get())
  setFiles({ options: { ...files.options, ...change } })
  if (files.query.trim()) void search(files.query)
}

export function toggleSearchFilters(): void {
  setFiles({ filtersShown: !filesOf(get()).filtersShown })
}

export function revealFile(path: string): void {
  void window.api.revealFile(path)
}

/** The folder shown changed on disk: read again what is shown of it. */
export function filesChanged(): void {
  const files = filesOf(get())
  if (frontOf(get()).view !== 'files' || !files.root) return
  for (const dir of [files.root, ...files.expanded]) void loadDir(dir)
  for (const path of files.tabs) void loadFile(path)
  if (files.query.trim()) void search(files.query)
}

/**
 * A path mentioned in a thread: the files come up on the thread's folder,
 * with that file open (at its line, when one was given).
 */
export async function openFromThread(cwd: string, path: string, line?: number): Promise<void> {
  const full = joinPath(cwd, path)
  const roots = await loadRoots()
  // The thread's folder when the file is in it, else the first folder that holds it.
  const root =
    [cwd, ...roots].find((candidate) => full === candidate || full.startsWith(`${candidate}/`)) ??
    cwd
  await showFiles(root)
  await openFile(full, line)
}
