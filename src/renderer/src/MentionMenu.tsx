import { useEffect, useRef } from 'react'
import { mentionOptionId } from './mentions'

const MENU =
  'absolute bottom-full left-0 right-0 z-20 mb-2 m-0 flex max-h-72 list-none flex-col overflow-y-auto rounded-[10px] border border-hair bg-card p-1.5 shadow-float'

/**
 * The files of the thread's folder that fit what is typed after "@". The
 * message box keeps the focus: this list only shows which row the keys act on.
 */
export function MentionMenu({
  id,
  files,
  loading,
  activeIndex,
  onHighlight,
  onPick
}: {
  id: string
  files: string[]
  loading: boolean
  activeIndex: number
  onHighlight: (index: number) => void
  onPick: (path: string) => void
}): React.JSX.Element {
  const activeRef = useRef<HTMLLIElement>(null)
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, files])

  if (loading || files.length === 0) {
    return (
      <div className={MENU} data-testid="mention-menu">
        <p className="m-0 px-3 py-2 text-[12.5px] text-quiet">
          {loading ? 'Listing the files of this folder.' : 'No file of this folder fits.'}
        </p>
      </div>
    )
  }
  return (
    <ul id={id} className={MENU} role="listbox" aria-label="Files" data-testid="mention-menu">
      {files.map((path, index) => {
        const active = index === activeIndex
        const slash = path.lastIndexOf('/')
        return (
          <li
            key={path}
            id={mentionOptionId(id, index)}
            ref={active ? activeRef : undefined}
            role="option"
            aria-selected={active}
            data-testid="mention-option"
            className="flex cursor-pointer items-baseline gap-2 rounded-md px-2.5 py-1.5 aria-selected:bg-track"
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => {
              if (!active) onHighlight(index)
            }}
            onClick={() => onPick(path)}
          >
            <span className="font-mono text-[12.5px] font-medium">{path.slice(slash + 1)}</span>
            {slash > 0 && (
              <span className="truncate font-mono text-[11.5px] text-quiet">
                {path.slice(0, slash)}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
