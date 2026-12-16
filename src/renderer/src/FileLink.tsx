// File paths Claude mentions in a thread, made into links when the file
// exists: a click opens it in the viewer (at its line, when one is given), a
// ⌘-click shows it in Finder.

import { useEffect } from 'react'
import { pathIn } from './file-paths'
import { joinPath, openFromThread, revealFile } from './files-actions'
import { useApp } from './store'

const key = (cwd: string, path: string): string => `${cwd}\0${path}`
/** Paths asked about and not answered yet, so each is asked once. */
const asking = new Set<string>()
let batch: { cwd: string; paths: string[] }[] = []
let timer: ReturnType<typeof setTimeout> | undefined

/** Asks the main process, in one batch per folder, which paths are files of the workspace. */
function ask(cwd: string, path: string): void {
  const id = key(cwd, path)
  if (asking.has(id) || id in useApp.getState().knownFiles) return
  asking.add(id)
  batch.push({ cwd, paths: [path] })
  clearTimeout(timer)
  timer = setTimeout(() => {
    const byFolder = new Map<string, string[]>()
    for (const entry of batch)
      byFolder.set(entry.cwd, [...(byFolder.get(entry.cwd) ?? []), ...entry.paths])
    batch = []
    for (const [folder, paths] of byFolder) {
      void window.api.existingFiles(paths, folder).then(
        (found) => {
          const known: Record<string, boolean> = {}
          for (const path of paths) known[key(folder, path)] = found.includes(path)
          useApp.setState((s) => ({ knownFiles: { ...s.knownFiles, ...known } }))
        },
        () => undefined
      )
    }
  }, 50)
}

/**
 * `text` as a link to the file it names when that file exists, else as it is.
 * `children` is what shows; the path itself shows when there are none.
 */
export function FileLink({
  cwd,
  text,
  children,
  className = ''
}: {
  cwd: string
  text: string
  children?: React.ReactNode
  className?: string
}): React.JSX.Element {
  const found = pathIn(text)
  const exists = useApp((s) => (found ? s.knownFiles[key(cwd, found.path)] : false))
  useEffect(() => {
    if (found) ask(cwd, found.path)
  }, [cwd, found?.path]) // eslint-disable-line react-hooks/exhaustive-deps
  const shown = children ?? text
  if (!found || !exists) return <span className={className}>{shown}</span>
  return (
    <a
      href="#"
      role="link"
      title="Open in the viewer (⌘-click: show in Finder)"
      data-testid="file-link"
      className={`cursor-pointer underline decoration-mark underline-offset-2 hover:decoration-ink ${className}`}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        if (event.metaKey) revealFile(joinPath(cwd, found.path))
        else void openFromThread(cwd, found.path, found.line)
      }}
    >
      {shown}
    </a>
  )
}
