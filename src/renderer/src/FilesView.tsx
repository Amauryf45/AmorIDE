// The files of a workspace: one of its folders as a tree on the left, with a
// search across it, and the files I open as tabs on the right. Read only.

import { useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { FileEntry, SearchHit } from '../../shared/types'
import { CodeViewer } from './CodeViewer'
import {
  addRoot,
  chooseRoot,
  closeTab,
  filesChanged,
  folderOf,
  joinPath,
  lineShown,
  loadDir,
  loadFile,
  openFile,
  revealFile,
  search,
  setSearchOptions,
  shownPath,
  toggleDir,
  toggleRaw,
  toggleSearchFilters
} from './files-actions'
import { Prose } from './Prose'
import { filesOf, useApp } from './store'
import { buttonClass } from './styles'
import { SearchIcon, RetryButton } from './ui'

const MARKDOWN = /\.(md|markdown|mdx)$/i
/** One empty list for every read, so a selector does not see a change each time. */
const NO_ROOTS: string[] = []

/** A Markdown file's YAML frontmatter, apart from the text it heads. */
function frontmatterOf(text: string): { front?: string; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  return match ? { front: match[1], body: text.slice(match[0].length) } : { body: text }
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

function sizeText(size: number): string {
  if (size < 1024) return `${size} bytes`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(0)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}

/** An image of a Markdown file, through the app's own protocol: only files of the workspace load. */
function localImage(path: string): string {
  return `amor-file://local/?path=${encodeURIComponent(path)}`
}

function Chevron({ open }: { open: boolean }): React.JSX.Element {
  return (
    <svg
      width="10"
      height="10"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="flex-none transition-transform"
      style={{ transform: open ? 'rotate(90deg)' : undefined }}
    >
      <path d="m9 6 6 6-6 6" />
    </svg>
  )
}

/** One folder's entries, its open folders drawn below them. */
function Folder({ dir, depth }: { dir: string; depth: number }): React.JSX.Element | null {
  const listing = useApp((s) => s.listings[dir])
  const { expanded, active } = useApp(
    useShallow((s) => ({ expanded: filesOf(s).expanded, active: filesOf(s).active }))
  )
  if (!listing) return null
  if ('error' in listing)
    return (
      <p className="m-0 py-1 text-[12px] text-err" style={{ paddingLeft: 12 + depth * 14 }}>
        {listing.error}
        <RetryButton onRetry={() => void loadDir(dir)} />
      </p>
    )
  if (listing.length === 0 && depth > 0)
    return (
      <p className="m-0 py-1 text-[12px] text-quiet" style={{ paddingLeft: 12 + depth * 14 }}>
        Empty
      </p>
    )
  return (
    <ul className="m-0 list-none p-0" role={depth === 0 ? 'tree' : 'group'}>
      {listing.map((entry: FileEntry) => {
        const open = entry.kind === 'dir' && expanded.includes(entry.path)
        return (
          <li
            key={entry.path}
            role="treeitem"
            aria-expanded={entry.kind === 'dir' ? open : undefined}
          >
            <button
              type="button"
              onClick={() =>
                entry.kind === 'dir' ? toggleDir(entry.path) : void openFile(entry.path)
              }
              data-testid="file-entry"
              data-kind={entry.kind}
              data-path={entry.path}
              aria-current={entry.path === active ? 'true' : undefined}
              className={`flex h-7 w-full items-center gap-1.5 rounded-md pr-2 text-left text-[13px] hover:bg-track ${
                entry.path === active ? 'bg-track font-semibold' : ''
              }`}
              style={{ paddingLeft: 8 + depth * 14 }}
            >
              {entry.kind === 'dir' ? (
                <Chevron open={open} />
              ) : (
                <span className="w-[10px] flex-none" />
              )}
              <span className={`truncate ${entry.kind === 'dir' ? 'font-medium' : ''}`}>
                {entry.name}
              </span>
            </button>
            {open && <Folder dir={entry.path} depth={depth + 1} />}
          </li>
        )
      })}
    </ul>
  )
}

/** What a search found, by file. */
function Results({ root }: { root: string }): React.JSX.Element | null {
  const results = useApp((s) => filesOf(s).results)
  const query = useApp((s) => filesOf(s).query)
  const searching = useApp((s) => filesOf(s).searching ?? false)
  if (!results || (searching && results.hits.length === 0 && !results.error))
    return searching ? (
      <p className="m-0 px-3 text-[12.5px] text-quiet" data-testid="search-running">
        Searching… a large repo can take a few seconds. “Files to include” narrows it.
      </p>
    ) : null
  if (results.error)
    return (
      <p className="m-0 px-3 text-[12.5px] text-err" data-testid="search-error">
        {results.error}
        <RetryButton onRetry={() => void search(query)} />
      </p>
    )
  if (results.hits.length === 0)
    return (
      <p className="m-0 px-3 text-[12.5px] text-quiet" data-testid="search-empty">
        Nothing found.
      </p>
    )
  const byFile = new Map<string, SearchHit[]>()
  for (const hit of results.hits) byFile.set(hit.file, [...(byFile.get(hit.file) ?? []), hit])
  return (
    <div className="flex flex-col gap-2 px-1.5" data-testid="search-results">
      <p className="m-0 px-1.5 text-[12px] text-quiet">
        {results.hits.length}
        {results.more ? '+' : ''} {results.hits.length === 1 ? 'line' : 'lines'} in {byFile.size}{' '}
        {byFile.size === 1 ? 'file' : 'files'}
        {results.more ? ' (the first ones only: say more to narrow it)' : ''}
      </p>
      {[...byFile].map(([file, hits]) => (
        <section key={file} className="flex flex-col">
          <h3 className="m-0 truncate px-1.5 font-mono text-[11.5px] font-semibold">{file}</h3>
          {hits.map((hit) => (
            <button
              key={hit.line}
              type="button"
              onClick={() => void openFile(joinPath(root, hit.file), hit.line)}
              data-testid="search-hit"
              className="flex gap-2 rounded-md px-1.5 py-0.5 text-left font-mono text-[11.5px] hover:bg-track"
            >
              <span className="w-8 flex-none text-right text-quiet">{hit.line}</span>
              <span className="truncate">{hit.text.trim()}</span>
            </button>
          ))}
        </section>
      ))}
    </div>
  )
}

/** A field that searches again a moment after typing stops. */
function useSettled(
  value: string,
  settle: (next: string) => void
): [string, (next: string) => void] {
  const [draft, setDraft] = useState(value)
  useEffect(() => {
    if (draft === value) return
    const timer = setTimeout(() => settle(draft), 200)
    return () => clearTimeout(timer)
  }, [draft, value, settle])
  return [draft, setDraft]
}

/** The three ways to read what is typed, as in VS Code, with its shortcuts. */
const TOGGLES = [
  { key: 'matchCase', label: 'Aa', title: 'Match case (⌥⌘C)', letter: 'c', testid: 'search-case' },
  {
    key: 'wholeWord',
    label: 'ab',
    title: 'Match whole word (⌥⌘W)',
    letter: 'w',
    testid: 'search-word'
  },
  {
    key: 'regex',
    label: '.*',
    title: 'Use regular expression (⌥⌘R)',
    letter: 'r',
    testid: 'search-regex'
  }
] as const

const changeInclude = (include: string): void => setSearchOptions({ include })
const changeExclude = (exclude: string): void => setSearchOptions({ exclude })
const changeQuery = (query: string): void => void search(query)

function FilterField({
  label,
  value,
  onSettle,
  placeholder,
  testid
}: {
  label: string
  placeholder: string
  value: string
  onSettle: (next: string) => void
  testid: string
}): React.JSX.Element {
  const [draft, setDraft] = useSettled(value, onSettle)
  return (
    <label className="flex flex-col gap-1 text-[11.5px] text-quiet">
      {label}
      <input
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onSettle(draft)
        }}
        placeholder={placeholder}
        spellCheck={false}
        data-testid={testid}
        className="h-7 rounded-md border border-hair bg-card px-2 font-mono text-[12px] text-ink outline-none focus:border-ink"
      />
    </label>
  )
}

function SearchBox(): React.JSX.Element {
  const { query, options, filtersShown } = useApp(
    useShallow((s) => ({
      query: filesOf(s).query,
      options: filesOf(s).options,
      filtersShown: filesOf(s).filtersShown
    }))
  )
  const [draft, setDraft] = useSettled(query, changeQuery)
  const filtering = options.include.trim() !== '' || options.exclude.trim() !== ''
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1.5">
        <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border border-hair bg-card pl-2.5 pr-1 text-quiet focus-within:border-ink">
          <SearchIcon />
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void search(draft)
              if (event.key === 'Escape' && draft) {
                event.preventDefault()
                setDraft('')
                void search('')
              }
              if (event.altKey && event.metaKey) {
                const toggle = TOGGLES.find((t) => event.code === `Key${t.letter.toUpperCase()}`)
                if (toggle) {
                  event.preventDefault()
                  setSearchOptions({ [toggle.key]: !options[toggle.key] })
                }
              }
            }}
            placeholder="Search in this folder"
            aria-label="Search in this folder"
            data-testid="files-search"
            data-keeps-escape={draft ? 'true' : undefined}
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-[12.5px] text-ink outline-none"
          />
          {TOGGLES.map((toggle) => (
            <button
              key={toggle.key}
              type="button"
              onClick={() => setSearchOptions({ [toggle.key]: !options[toggle.key] })}
              aria-pressed={options[toggle.key]}
              aria-label={toggle.title}
              title={toggle.title}
              data-testid={toggle.testid}
              className={`grid h-6 w-6 flex-none place-items-center rounded font-mono text-[11px] ${
                options[toggle.key]
                  ? 'bg-ink text-card'
                  : 'text-quiet hover:bg-track hover:text-ink'
              } ${toggle.key === 'wholeWord' ? 'underline underline-offset-2' : ''}`}
            >
              {toggle.label}
            </button>
          ))}
        </label>
        <button
          type="button"
          onClick={toggleSearchFilters}
          aria-pressed={filtersShown}
          aria-label="Files to include and exclude"
          title={
            filtersShown
              ? 'Hide the file filters'
              : filtering
                ? 'File filters: on'
                : 'Files to include and exclude'
          }
          data-testid="search-filters"
          className={`relative grid size-8 flex-none place-items-center rounded-lg border text-[14px] ${
            filtersShown
              ? 'border-ink bg-track text-ink'
              : 'border-hair bg-card text-quiet hover:border-mark hover:text-ink'
          }`}
        >
          ⋯
          {!filtersShown && filtering && (
            <span
              aria-hidden="true"
              data-testid="search-filters-on"
              className="absolute right-1 top-1 size-1.5 rounded-full bg-ink"
            />
          )}
        </button>
      </div>
      {filtersShown && (
        <div className="flex flex-col gap-1.5 px-0.5" data-testid="search-filter-fields">
          <FilterField
            label="Files to include"
            value={options.include}
            onSettle={changeInclude}
            placeholder="e.g. *.ts, src/"
            testid="search-include"
          />
          <FilterField
            label="Files to exclude"
            value={options.exclude}
            onSettle={changeExclude}
            placeholder="e.g. *.test.ts, dist"
            testid="search-exclude"
          />
        </div>
      )}
    </div>
  )
}

function Sidebar(): React.JSX.Element {
  const roots = useApp((s) => s.fileRoots[s.workspaceId] ?? NO_ROOTS)
  const { root, query } = useApp(
    useShallow((s) => ({ root: filesOf(s).root, query: filesOf(s).query }))
  )
  const home = useApp((s) => s.home)
  const short = (path: string): string =>
    home && path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path
  return (
    <aside
      aria-label="Folder"
      className="flex w-[300px] flex-none flex-col gap-2.5 border-r border-hair bg-side px-2.5 pb-3 pt-4"
    >
      <div className="flex items-center gap-1.5 px-0.5">
        <select
          value={root ?? ''}
          onChange={(event) => void chooseRoot(event.target.value)}
          aria-label="Folder shown"
          data-testid="files-root"
          className="h-8 min-w-0 flex-1 rounded-lg border border-hair bg-card px-2 font-mono text-[12px]"
        >
          {!root && <option value="">Choose a folder</option>}
          {roots.map((path) => (
            <option key={path} value={path}>
              {short(path)}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => void addRoot()}
          title="Add a folder to this workspace"
          data-testid="files-add-root"
          className={buttonClass('secondary', 'sm')}
        >
          Add…
        </button>
      </div>
      {root && <SearchBox />}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!root ? (
          <p className="m-0 px-2 text-[13px] text-quiet">
            The folders of this workspace&apos;s threads and its tasks folder show here. Add another
            with “Add…”.
          </p>
        ) : query.trim() ? (
          <Results root={root} />
        ) : (
          <Folder dir={root} depth={0} />
        )}
      </div>
    </aside>
  )
}

/** The file in front: rendered Markdown, its text, or why it is not shown. */
function Viewer({ path }: { path: string }): React.JSX.Element {
  const content = useApp((s) => s.contents[path])
  const { root, raw, line } = useApp(
    useShallow((s) => ({
      root: filesOf(s).root,
      raw: filesOf(s).raw.includes(path),
      line: filesOf(s).line?.path === path ? filesOf(s).line?.line : undefined
    }))
  )
  const markdown = MARKDOWN.test(path)
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 flex-none items-center gap-2 border-b border-hair px-4 text-[12.5px] text-quiet">
        <span className="min-w-0 flex-1 truncate font-mono" data-testid="viewer-path">
          {shownPath(path, root)}
        </span>
        {markdown && (
          <button
            type="button"
            onClick={() => toggleRaw(path)}
            aria-pressed={raw}
            data-testid="md-raw"
            className={buttonClass('ghost', 'sm')}
          >
            {raw ? 'Rendered' : 'Raw'}
          </button>
        )}
        <button
          type="button"
          onClick={() => revealFile(path)}
          data-testid="reveal-file"
          className={buttonClass('ghost', 'sm')}
        >
          Show in Finder
        </button>
      </div>
      <div className="min-h-0 flex-1">
        {!content ? (
          <p className="m-0 p-6 text-quiet">Reading the file.</p>
        ) : 'error' in content ? (
          <p className="m-0 p-6 text-[13px] text-err" data-testid="viewer-error">
            {content.error}
            <RetryButton onRetry={() => void loadFile(path)} />
          </p>
        ) : content.kind === 'binary' ? (
          <p className="m-0 p-6 text-quiet">This file is not text ({sizeText(content.size)}).</p>
        ) : content.kind === 'too-large' ? (
          <p className="m-0 p-6 text-quiet">
            This file is too large to show here ({sizeText(content.size)}). “Show in Finder” opens
            it elsewhere.
          </p>
        ) : markdown && !raw ? (
          <div className="h-full overflow-y-auto" data-testid="md-rendered">
            <div className="mx-auto max-w-[820px] px-10 pb-16 pt-6">
              {frontmatterOf(content.text).front !== undefined && (
                <details
                  className="mb-5 rounded-lg border border-hair bg-side px-3 py-2 text-[12.5px]"
                  data-testid="md-frontmatter"
                >
                  <summary className="cursor-pointer text-quiet">Frontmatter</summary>
                  <pre className="m-0 mt-2 whitespace-pre-wrap font-mono text-[12px]">
                    {frontmatterOf(content.text).front}
                  </pre>
                </details>
              )}
              <Prose
                text={frontmatterOf(content.text).body}
                openFile={(target) => {
                  const [file, anchor] = target.split('#')
                  if (file) void openFile(joinPath(folderOf(path), file))
                  else if (anchor) document.getElementById(anchor)?.scrollIntoView()
                }}
                imageUrl={(src) => localImage(joinPath(folderOf(path), src))}
              />
            </div>
          </div>
        ) : (
          <CodeViewer text={content.text} path={path} line={line} onLineShown={lineShown} />
        )}
      </div>
    </div>
  )
}

function Tabs(): React.JSX.Element {
  const { tabs, active } = useApp(
    useShallow((s) => ({ tabs: filesOf(s).tabs, active: filesOf(s).active }))
  )
  return (
    <div
      role="tablist"
      aria-label="Open files"
      className="flex h-10 flex-none items-end gap-0.5 overflow-x-auto border-b border-hair bg-side px-2"
    >
      {tabs.map((path) => {
        const selected = path === active
        return (
          <div
            key={path}
            role="tab"
            aria-selected={selected}
            data-testid="file-tab"
            data-path={path}
            className={`flex h-8 flex-none items-center gap-1 rounded-t-md border border-b-0 pl-3 pr-1 text-[12.5px] ${
              selected
                ? 'border-hair bg-card font-semibold text-ink'
                : 'border-transparent text-quiet hover:text-ink'
            }`}
          >
            <button
              type="button"
              onClick={() => void openFile(path)}
              title={path}
              className="max-w-[200px] truncate"
            >
              {baseName(path)}
            </button>
            <button
              type="button"
              onClick={() => closeTab(path)}
              aria-label={`Close ${baseName(path)}`}
              data-testid="file-tab-close"
              className="grid size-5 place-items-center rounded text-quiet hover:bg-track hover:text-ink"
            >
              ×
            </button>
          </div>
        )
      })}
    </div>
  )
}

/** The centre of the window when "Files" is chosen. */
export function FilesView(): React.JSX.Element {
  const active = useApp((s) => filesOf(s).active)
  const hasTabs = useApp((s) => filesOf(s).tabs.length > 0)
  useEffect(() => window.api.onFilesChanged(filesChanged), [])
  return (
    <main data-testid="files" className="flex min-w-0 flex-1">
      <Sidebar />
      <section className="flex min-w-0 flex-1 flex-col bg-card">
        {hasTabs && <Tabs />}
        {active ? (
          <Viewer key={active} path={active} />
        ) : (
          <p className="m-0 p-10 text-[14px] text-quiet">
            Open a file from the tree, or search the folder.
          </p>
        )}
      </section>
    </main>
  )
}
