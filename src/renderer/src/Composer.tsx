import { useEffect, useRef, useState } from 'react'
import type { BoardTask, ImageMediaType, PermissionModeName } from '../../shared/types'
import { isEmpty, type Draft } from './drafts'
import { MODES, matchCommands, slashOptionId, slashQuery, type ThreadView } from './model'
import { SlashMenu } from './SlashMenu'
import { taskNote } from './tasks-model'

const IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
const MAX_IMAGES = 5
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const SLASH_MENU_ID = 'slash-menu'

/** A message as the box gives it to be sent. */
export interface OutgoingMessage {
  /** What was written, trimmed. */
  text: string
  attachments: Draft['attachments']
  /** What goes before it to tell Claude about the thread's task. */
  note?: string
}

interface ComposerProps {
  thread: ThreadView
  /** What is written in this thread and not sent yet. */
  draft: Draft
  onDraft: (change: (current: Draft) => Draft) => void
  /** The thread's task, when I was not asked yet whether Claude is told about it. */
  taskToAsk?: BoardTask
  onSend: (message: OutgoingMessage) => void
  /** I answered, yes or no, whether Claude is told about this task. */
  onAnswered: (taskId: string) => void
  onStop: () => void
  onMode: (mode: PermissionModeName) => void
}

/**
 * The message box of a thread: text, pasted images, the "/" menu, the question
 * about the thread's task, the permission mode, Send and Stop. Give it a `key`
 * per thread: what it holds besides the draft belongs to one thread.
 */
export function Composer({
  thread,
  draft,
  onDraft,
  taskToAsk,
  onSend,
  onAnswered,
  onStop,
  onMode
}: ComposerProps): React.JSX.Element {
  const [attachNote, setAttachNote] = useState<string>()
  // The highlighted row of the "/" menu, kept only for the text it was set on.
  const [menuPick, setMenuPick] = useState({ query: '', index: 0 })
  // The text on which Esc closed the menu. Typing anything else opens it again.
  const [menuClosedOn, setMenuClosedOn] = useState<string>()
  // True while the message waits for my answer: is Claude told about the task or not.
  const [asking, setAsking] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const yesRef = useRef<HTMLButtonElement>(null)

  const busy = thread.state === 'running' || thread.state === 'waiting'
  const showQuestion = asking && taskToAsk !== undefined
  const slash = slashQuery(draft.text)
  const commandsLoading = slash !== undefined && thread.commands === undefined
  const matches = slash === undefined ? [] : matchCommands(thread.commands ?? [], slash)
  const menuOpen =
    slash !== undefined && menuClosedOn !== draft.text && (commandsLoading || matches.length > 0)
  const menuIndex = menuPick.query === slash ? Math.min(menuPick.index, matches.length - 1) : 0
  const modeOptions =
    thread.mode && !MODES.some((m) => m.value === thread.mode)
      ? [...MODES, { value: thread.mode as PermissionModeName, label: thread.mode }]
      : MODES
  const unrendered = Object.values(thread.rawTypes).reduce((a, b) => a + b, 0)

  // The question takes the focus when it opens, so that Enter answers yes.
  useEffect(() => {
    if (showQuestion) yesRef.current?.focus()
  }, [showQuestion])

  const setText = (text: string): void => onDraft((current) => ({ ...current, text }))

  const addImage = (file: File): void => {
    if (file.size > MAX_IMAGE_BYTES) {
      setAttachNote('That image is larger than 5 MB and was not added.')
      return
    }
    const reader = new FileReader()
    reader.onload = () =>
      onDraft((current) => {
        if (current.attachments.length >= MAX_IMAGES) {
          setAttachNote(`A message carries at most ${MAX_IMAGES} images.`)
          return current
        }
        const attachment = {
          id: crypto.randomUUID(),
          mediaType: file.type as ImageMediaType,
          dataUrl: String(reader.result)
        }
        return { ...current, attachments: [...current.attachments, attachment] }
      })
    reader.readAsDataURL(file)
  }

  const onPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>): void => {
    const files = Array.from(event.clipboardData.items)
      .filter((entry) => entry.kind === 'file' && IMAGE_TYPES.includes(entry.type))
      .map((entry) => entry.getAsFile())
      .filter((file): file is File => file !== null)
    if (files.length === 0) return
    // Images become attachments. Pasted text is left to the text box as usual.
    event.preventDefault()
    setAttachNote(undefined)
    files.forEach(addImage)
  }

  const send = (note?: string): void => {
    if (isEmpty(draft)) return
    const message: OutgoingMessage = { text: draft.text.trim(), attachments: draft.attachments }
    if (note) message.note = note
    onDraft(() => ({ text: '', attachments: [] }))
    setAttachNote(undefined)
    onSend(message)
  }

  /**
   * Enter or the Send button. The first message of a thread that has a task
   * asks before it leaves: tell Claude about the task or not.
   */
  const submit = (): void => {
    if (isEmpty(draft)) return
    if (taskToAsk) setAsking(true)
    else send()
  }

  /** My answer to the question. Either way the message is sent, and the question is not asked again. */
  const answer = (tell: boolean): void => {
    setAsking(false)
    inputRef.current?.focus()
    if (!taskToAsk || isEmpty(draft)) return
    onAnswered(taskToAsk.id)
    send(tell ? taskNote(taskToAsk) : undefined)
  }

  const backToMessage = (): void => {
    setAsking(false)
    inputRef.current?.focus()
  }

  const stop = (): void => {
    if (busy) onStop()
  }

  const pickCommand = (name: string): void => {
    // The space ends the name: the menu closes and arguments can follow.
    setText(`/${name} `)
    inputRef.current?.focus()
  }

  /** Keys the "/" menu takes before the message box does. True when it took one. */
  const menuKey = (event: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!menuOpen || slash === undefined) return false
    if (event.key === 'Escape') {
      event.preventDefault()
      setMenuClosedOn(draft.text)
      return true
    }
    if (matches.length === 0) return false
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      setMenuPick({ query: slash, index: (menuIndex + step + matches.length) % matches.length })
      return true
    }
    const chosen = matches[menuIndex]
    if (event.key === 'Tab' && !event.shiftKey) {
      event.preventDefault()
      pickCommand(chosen.name)
      return true
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      // A name already typed in full is sent as it is. Otherwise Enter completes it.
      if (chosen.name.toLowerCase() === slash) return false
      event.preventDefault()
      pickCommand(chosen.name)
      return true
    }
    return false
  }

  return (
    <form
      className="composer"
      data-testid="composer"
      hidden={!thread.loaded}
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      {showQuestion && taskToAsk && (
        <div
          className="note-question"
          role="group"
          aria-labelledby="note-question-title"
          data-testid="task-note-question"
          onKeyDown={(e) => {
            if (e.key === 'Escape') backToMessage()
          }}
        >
          <p id="note-question-title" className="note-question-title">
            Tell Claude this thread is about “{taskToAsk.title}”?
          </p>
          <p className="quiet">
            {draft.text.trim().startsWith('/')
              ? 'This would be sent as a message of its own, before your command:'
              : 'This would go before your message:'}
          </p>
          <pre className="note-preview" data-testid="task-note-preview">
            {taskNote(taskToAsk)}
          </pre>
          <div className="note-question-actions">
            <button
              type="button"
              className="primary"
              ref={yesRef}
              onClick={() => answer(true)}
              data-testid="task-note-yes"
            >
              Yes, add it
            </button>
            <button type="button" onClick={() => answer(false)} data-testid="task-note-no">
              No, send as written
            </button>
            <span className="quiet">Asked once for this task. Esc goes back to the message.</span>
          </div>
        </div>
      )}
      {draft.attachments.length > 0 && (
        <ul className="attachments" data-testid="attachments">
          {draft.attachments.map((a, index) => (
            <li key={a.id}>
              <img src={a.dataUrl} alt={`Pasted image ${index + 1}`} />
              <button
                type="button"
                onClick={() =>
                  onDraft((current) => ({
                    ...current,
                    attachments: current.attachments.filter((x) => x.id !== a.id)
                  }))
                }
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {attachNote && <p className="note error">{attachNote}</p>}
      <div className="composer-field">
        {menuOpen && (
          <SlashMenu
            id={SLASH_MENU_ID}
            commands={matches}
            loading={commandsLoading}
            activeIndex={menuIndex}
            onHighlight={(index) => setMenuPick({ query: slash ?? '', index })}
            onPick={(command) => pickCommand(command.name)}
          />
        )}
        <textarea
          ref={inputRef}
          value={draft.text}
          onChange={(e) => {
            setText(e.target.value)
            setMenuClosedOn(undefined)
          }}
          onPaste={onPaste}
          onKeyDown={(e) => {
            if (menuKey(e)) return
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              submit()
            } else if (e.key === 'Escape') {
              if (showQuestion) backToMessage()
              else stop()
            }
          }}
          placeholder="Message Claude. Type / for skills and commands. Paste an image to attach it."
          rows={3}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={menuOpen}
          aria-controls={menuOpen && !commandsLoading ? SLASH_MENU_ID : undefined}
          aria-activedescendant={
            menuOpen && matches.length > 0 ? slashOptionId(SLASH_MENU_ID, menuIndex) : undefined
          }
          data-testid="composer-input"
        />
      </div>
      <div className="composer-bar">
        <label className="mode">
          <span>Permissions</span>
          <select
            value={thread.mode ?? ''}
            onChange={(e) => onMode(e.target.value as PermissionModeName)}
            data-testid="mode-select"
          >
            {!thread.mode && <option value="">From your settings</option>}
            {modeOptions.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        {unrendered > 0 && (
          <span
            className="quiet unrendered"
            title={Object.entries(thread.rawTypes)
              .map(([type, count]) => `${type}: ${count}`)
              .join('\n')}
          >
            {unrendered} {unrendered === 1 ? 'event' : 'events'} not shown yet
          </span>
        )}
        <span className="spacer" />
        <span className="quiet keys">
          {menuOpen
            ? 'Enter or Tab picks, Esc closes the list'
            : busy
              ? 'Esc stops'
              : 'Enter sends, Shift+Enter adds a line'}
        </span>
        {busy && (
          <button type="button" className="stop" onClick={stop} data-testid="stop">
            Stop
          </button>
        )}
        <button className="primary" type="submit" disabled={isEmpty(draft)} data-testid="send">
          Send
        </button>
      </div>
    </form>
  )
}
