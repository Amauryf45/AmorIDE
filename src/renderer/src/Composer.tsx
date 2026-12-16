import { useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { ImageMediaType, PermissionModeName } from '../../shared/types'
import {
  changeMode,
  send,
  stop,
  taskNoteAnswered,
  updateDraft,
  type OutgoingMessage
} from './actions'
import { EMPTY_DRAFT, isEmpty, type Draft } from './drafts'
import { MODES, matchCommands, slashOptionId, slashQuery } from './model'
import { MentionMenu } from './MentionMenu'
import { ModelSelect } from './ModelSelect'
import { insertMention, matchFiles, mentionAt, mentionOptionId } from './mentions'
import { SlashMenu } from './SlashMenu'
import { boardOf, useApp } from './store'
import { taskNote, taskToTell } from './tasks-model'
import { Kbd } from './ui'
import { buttonClass } from './styles'

const IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
const MAX_IMAGES = 5
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const SLASH_MENU_ID = 'slash-menu'
const MENTION_MENU_ID = 'mention-menu'

/** The files of each folder, for "@", read once per folder and again after a minute. */
const folderFiles = new Map<string, { files: string[]; at: number }>()

/** The files of the thread's folder while the "@" menu is open. Undefined while they are read. */
function useFolderFiles(cwd: string, wanted: boolean): string[] | undefined {
  const [, redraw] = useState(0)
  const known = folderFiles.get(cwd)
  // The app's clock, not Date.now(): drawing stays pure.
  const now = useApp((s) => s.now)
  const fresh = known !== undefined && now - known.at < 60_000
  useEffect(() => {
    if (!wanted || fresh) return
    let current = true
    window.api.allFiles(cwd).then(
      (files) => {
        folderFiles.set(cwd, { files, at: Date.now() })
        if (current) redraw((n) => n + 1)
      },
      () => {
        // Not a folder the workspace shows: nothing to offer.
        folderFiles.set(cwd, { files: [], at: Date.now() })
        if (current) redraw((n) => n + 1)
      }
    )
    return () => {
      current = false
    }
  }, [cwd, wanted, fresh])
  return known?.files
}

/**
 * The message box of a thread: text, pasted images, the "/" menu, the question
 * about the thread's task, the permission mode, Send and Stop. Give it a `key`
 * per thread: what it holds besides the draft belongs to one thread.
 */
export function Composer({ id }: { id: string }): React.JSX.Element {
  const thread = useApp(
    useShallow((s) => {
      const t = s.threads.find((x) => x.id === id)!
      return {
        state: t.state,
        cwd: t.cwd,
        mode: t.mode,
        commands: t.commands,
        loaded: t.loaded,
        rawTypes: t.rawTypes,
        taskId: t.taskId,
        stepId: t.stepId,
        taskNoteFor: t.taskNoteFor
      }
    })
  )
  const draft = useApp((s) => s.drafts[id] ?? EMPTY_DRAFT)
  const tasks = useApp((s) => boardOf(s).tasks)
  const onDraft = (change: (current: Draft) => Draft): void => updateDraft(id, change)
  const taskToAsk = taskToTell(thread, tasks)

  const [attachNote, setAttachNote] = useState<string>()
  // The highlighted row of the "/" menu, kept only for the text it was set on.
  const [menuPick, setMenuPick] = useState({ query: '', index: 0 })
  // The text on which Esc closed the menu. Typing anything else opens it again.
  const [menuClosedOn, setMenuClosedOn] = useState<string>()
  // Where the cursor is, for the "@" menu; and the same bookkeeping as the "/" menu.
  const [caret, setCaret] = useState(0)
  const [mentionPick, setMentionPick] = useState({ query: '', index: 0 })
  const [mentionClosedOn, setMentionClosedOn] = useState<string>()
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
  const mention = slash === undefined ? mentionAt(draft.text, caret) : undefined
  const mentionOpen = mention !== undefined && mentionClosedOn !== draft.text
  const folderFiles = useFolderFiles(thread.cwd, mentionOpen)
  const mentionMatches = mention && folderFiles ? matchFiles(folderFiles, mention.query) : []
  const mentionIndex =
    mention && mentionPick.query === mention.query
      ? Math.min(mentionPick.index, Math.max(mentionMatches.length - 1, 0))
      : 0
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

  const sendNow = (note?: string): void => {
    if (isEmpty(draft)) return
    const message: OutgoingMessage = { text: draft.text.trim(), attachments: draft.attachments }
    if (note) message.note = note
    onDraft(() => ({ text: '', attachments: [] }))
    setAttachNote(undefined)
    void send(id, message)
  }

  /** Enter or Send. The first message of a thread that has a task asks first: tell Claude about the task or not. */
  const submit = (): void => {
    if (isEmpty(draft)) return
    if (taskToAsk) setAsking(true)
    else sendNow()
  }

  /** My answer to the question. Either way the message is sent, and the question is not asked again. */
  const answer = (tell: boolean): void => {
    setAsking(false)
    inputRef.current?.focus()
    if (!taskToAsk || isEmpty(draft)) return
    taskNoteAnswered(id, taskToAsk.id)
    sendNow(tell ? taskNote(taskToAsk, thread.stepId) : undefined)
  }

  const backToMessage = (): void => {
    setAsking(false)
    inputRef.current?.focus()
  }

  const pickCommand = (name: string): void => {
    // The space ends the name: the menu closes and arguments can follow.
    setText(`/${name} `)
    inputRef.current?.focus()
  }

  const pickFile = (path: string): void => {
    if (!mention) return
    const next = insertMention(draft.text, mention, caret, path)
    setText(next.text)
    setCaret(next.caret)
    requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.setSelectionRange(next.caret, next.caret)
    })
  }

  /** Keys the "@" menu takes before the message box does. True when it took one. */
  const mentionKey = (event: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!mentionOpen || !mention) return false
    if (event.key === 'Escape') {
      event.preventDefault()
      setMentionClosedOn(draft.text)
      return true
    }
    if (mentionMatches.length === 0) return false
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      setMentionPick({
        query: mention.query,
        index: (mentionIndex + step + mentionMatches.length) % mentionMatches.length
      })
      return true
    }
    if (
      (event.key === 'Tab' && !event.shiftKey) ||
      (event.key === 'Enter' && !event.shiftKey && !event.metaKey)
    ) {
      event.preventDefault()
      pickFile(mentionMatches[mentionIndex])
      return true
    }
    return false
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
    if (event.key === 'Enter' && !event.shiftKey && !event.metaKey) {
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
      data-testid="composer"
      hidden={!thread.loaded}
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      className="flex flex-col gap-2 px-5 pb-4 pt-3"
    >
      {showQuestion && taskToAsk && (
        <div
          role="group"
          aria-labelledby="note-question-title"
          data-testid="task-note-question"
          data-keeps-escape="true"
          onKeyDown={(e) => {
            if (e.key === 'Escape') backToMessage()
          }}
          className="flex flex-col gap-1.5 rounded-[10px] border border-hair bg-side px-4 py-3"
        >
          <p id="note-question-title" className="m-0 font-semibold">
            Tell Claude this thread is about “{taskToAsk.title}”?
          </p>
          <p className="m-0 text-[12.5px] text-quiet">
            {draft.text.trim().startsWith('/')
              ? 'This would be sent as a message of its own, before your command:'
              : 'This would go before your message:'}
          </p>
          <pre
            data-testid="task-note-preview"
            className="m-0 whitespace-pre-wrap font-mono text-[12px] leading-[1.5] text-quiet [overflow-wrap:anywhere]"
          >
            {taskNote(taskToAsk, thread.stepId)}
          </pre>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <button
              type="button"
              ref={yesRef}
              onClick={() => answer(true)}
              data-testid="task-note-yes"
              className={buttonClass('primary', 'sm')}
            >
              Yes, add it
            </button>
            <button
              type="button"
              onClick={() => answer(false)}
              data-testid="task-note-no"
              className={buttonClass('secondary', 'sm')}
            >
              No, send as written
            </button>
            <span className="text-[12px] text-quiet">
              Asked once for this task. Esc goes back to the message.
            </span>
          </div>
        </div>
      )}
      {draft.attachments.length > 0 && (
        <ul data-testid="attachments" className="m-0 flex list-none flex-wrap gap-2 p-0">
          {draft.attachments.map((a, index) => (
            <li key={a.id} className="flex flex-col items-start gap-1">
              <img
                src={a.dataUrl}
                alt={`Pasted ${index + 1}`}
                className="h-16 rounded-md border border-hair"
              />
              <button
                type="button"
                className="text-[12px] text-quiet underline"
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
      {attachNote && <p className="m-0 text-[13px] text-err">{attachNote}</p>}
      <div className="relative">
        {mentionOpen && (
          <MentionMenu
            id={MENTION_MENU_ID}
            files={mentionMatches}
            loading={folderFiles === undefined}
            activeIndex={mentionIndex}
            onHighlight={(index) => setMentionPick({ query: mention?.query ?? '', index })}
            onPick={pickFile}
          />
        )}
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
            setCaret(e.target.selectionStart)
            setMenuClosedOn(undefined)
            setMentionClosedOn(undefined)
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onPaste={onPaste}
          onKeyDown={(e) => {
            if (mentionKey(e) || menuKey(e)) return
            if (e.key === 'Enter' && !e.shiftKey && !e.metaKey) {
              e.preventDefault()
              submit()
            }
          }}
          // Esc closes the window, except while the "/" menu or the question has a use for it.
          data-keeps-escape={menuOpen || mentionOpen || showQuestion ? 'true' : undefined}
          placeholder="Message Claude. Type / for skills and commands, @ for a file. Paste an image to attach it."
          rows={2}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={menuOpen || mentionOpen}
          aria-controls={
            mentionOpen && mentionMatches.length > 0
              ? MENTION_MENU_ID
              : menuOpen && !commandsLoading
                ? SLASH_MENU_ID
                : undefined
          }
          aria-activedescendant={
            mentionOpen && mentionMatches.length > 0
              ? mentionOptionId(MENTION_MENU_ID, mentionIndex)
              : menuOpen && matches.length > 0
                ? slashOptionId(SLASH_MENU_ID, menuIndex)
                : undefined
          }
          data-testid="composer-input"
          className="block w-full resize-none rounded-[10px] border border-mark bg-card px-3 py-2.5 text-[15px] leading-[1.5] placeholder:text-quiet"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2.5 text-[12px] text-quiet">
        <label className="inline-flex items-center gap-1.5">
          Permissions
          <select
            value={thread.mode ?? ''}
            onChange={(e) => void changeMode(id, e.target.value as PermissionModeName)}
            data-testid="mode-select"
            className="h-7 rounded-md border border-hair bg-card px-1.5 text-[12px] text-ink"
          >
            {!thread.mode && <option value="">From your settings</option>}
            {modeOptions.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <ModelSelect id={id} />
        {unrendered > 0 && (
          <span
            title={Object.entries(thread.rawTypes)
              .map(([type, count]) => `${type}: ${count}`)
              .join('\n')}
          >
            {unrendered} {unrendered === 1 ? 'event' : 'events'} not shown yet
          </span>
        )}
        <span className="flex-1" />
        <span>
          {menuOpen
            ? 'Enter or Tab picks, Esc closes the list'
            : 'Enter sends, Shift+Enter adds a line'}
        </span>
        {busy && (
          <button
            type="button"
            onClick={() => stop(id)}
            data-testid="stop"
            className={`${buttonClass('secondary', 'sm')} border-err text-err`}
          >
            Stop <Kbd className="border-err/40 text-err">⌘.</Kbd>
          </button>
        )}
        <button
          type="submit"
          disabled={isEmpty(draft)}
          data-testid="send"
          className={buttonClass('primary', 'sm')}
        >
          Send
        </button>
      </div>
    </form>
  )
}
