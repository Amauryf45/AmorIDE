import { useEffect, useRef } from 'react'
import type { SlashCommandInfo } from '../../shared/types'
import { slashOptionId } from './model'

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
      <div className="slash-menu" data-testid="slash-menu">
        <p className="quiet slash-note">Loading the skills and commands of this folder.</p>
      </div>
    )
  }

  return (
    <ul
      id={id}
      className="slash-menu"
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
            className="slash-option"
            data-testid="slash-option"
            // Keep the focus in the message box when a row is clicked.
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => {
              if (!active) onHighlight(index)
            }}
            onClick={() => onPick(command)}
          >
            <span className="slash-name" title={`/${command.name}`}>
              /{command.name}
              {command.argumentHint && <span className="slash-hint"> {command.argumentHint}</span>}
            </span>
            <span className="slash-description">
              {command.builtin && <span className="slash-origin">Claude Code</span>}
              {command.description}
            </span>
          </li>
        )
      })}
    </ul>
  )
}
