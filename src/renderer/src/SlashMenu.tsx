import { useEffect, useRef } from 'react'
import type { SlashCommandInfo } from '../../shared/types'
import { slashOptionId } from './model'

const MENU =
  'slash-menu absolute bottom-full left-0 right-0 z-20 mb-2 m-0 flex max-h-72 list-none flex-col overflow-y-auto rounded-[10px] border border-hair bg-card p-1.5 shadow-float'

/**
 * The skills and commands that fit what is typed after "/". The message box
 * keeps the focus: this list only shows which row the keys act on.
 */
export function SlashMenu({
  id,
  commands,
  loading,
  activeIndex,
  onHighlight,
  onPick
}: {
  id: string
  commands: SlashCommandInfo[]
  loading: boolean
  activeIndex: number
  onHighlight: (index: number) => void
  onPick: (command: SlashCommandInfo) => void
}): React.JSX.Element {
  const activeRef = useRef<HTMLLIElement>(null)

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, commands])

  if (loading) {
    return (
      <div className={MENU} data-testid="slash-menu">
        <p className="m-0 px-3 py-2 text-[12.5px] text-quiet">
          Loading the skills and commands of this folder.
        </p>
      </div>
    )
  }

  return (
    <ul
      id={id}
      className={MENU}
      role="listbox"
      aria-label="Skills and commands"
      data-testid="slash-menu"
    >
      {commands.map((command, index) => {
        const active = index === activeIndex
        return (
          <li
            key={command.name}
            id={slashOptionId(id, index)}
            ref={active ? activeRef : undefined}
            role="option"
            aria-selected={active}
            className="slash-option flex cursor-pointer flex-col gap-0.5 rounded-md px-2.5 py-1.5 aria-selected:bg-track"
            data-testid="slash-option"
            // Keep the focus in the message box when a row is clicked.
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => {
              if (!active) onHighlight(index)
            }}
            onClick={() => onPick(command)}
          >
            <span
              className="slash-name truncate font-mono text-[12.5px] font-medium"
              title={`/${command.name}`}
            >
              /{command.name}
              {command.argumentHint && <span className="text-quiet"> {command.argumentHint}</span>}
            </span>
            <span className="slash-description truncate text-[12px] text-quiet">
              {command.builtin && (
                <span className="mr-1.5 rounded border border-hair px-1 text-[10.5px]">
                  Claude Code
                </span>
              )}
              {command.description}
            </span>
          </li>
        )
      })}
    </ul>
  )
}
