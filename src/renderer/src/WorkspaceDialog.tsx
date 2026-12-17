// The workspace forms, from the "+" of the switcher and the app's ⋯ menu: make
// a workspace on a folder, rename it, change how it reads its tasks, put it
// away, and preview a mapping a thread wrote before keeping it. Nothing is
// kept before I confirm, and the preview shows what would be on the board.

import { Dialog } from 'radix-ui'
import { useEffect, useState } from 'react'
import type { BoardStatus, MappingChoice, MappingPreview } from '../../shared/types'
import { folderName } from './model'
import { boardOf, useApp, type WorkspaceDialog as Form } from './store'
import { buttonClass } from './styles'
import { Kbd } from './ui'
import {
  createWorkspace,
  hideWorkspace,
  openWorkspaceDialog,
  renameWorkspace,
  setReading,
  startMappingThread
} from './workspace-actions'

const STATUS_WORDS: Record<BoardStatus, string> = {
  todo: 'to do',
  'in-progress': 'in progress',
  'in-review': 'in review',
  done: 'done',
  dropped: 'dropped',
  unknown: 'unknown'
}

const field =
  'h-9 rounded-lg border border-hair bg-card px-3 text-[13px] text-ink outline-none focus:border-ink'

/** What a way of reading tasks finds in a folder, asked again when either changes. */
function usePreview(folder: string, choice: unknown): MappingPreview | undefined {
  const [preview, setPreview] = useState<{ key: string; value: MappingPreview }>()
  const key = JSON.stringify([folder, choice])
  useEffect(() => {
    if (!folder.startsWith('/') || choice === undefined) return
    let current = true
    const timer = setTimeout(() => {
      window.api.previewMapping(folder, choice).then(
        (value) => current && setPreview({ key, value }),
        (error: Error) =>
          current &&
          setPreview({
            key,
            value: {
              errors: [
                error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
              ],
              tasks: [],
              counts: {}
            }
          })
      )
    }, 250)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [folder, choice, key])
  return preview?.key === key ? preview.value : undefined
}

function Preview({ preview }: { preview: MappingPreview | undefined }): React.JSX.Element {
  if (!preview) return <p className="m-0 text-[12.5px] text-quiet">Reading the folder…</p>
  const counts = Object.entries(preview.counts) as [BoardStatus, number][]
  return (
    <div
      className="flex flex-col gap-2 rounded-lg border border-hair bg-side p-3"
      data-testid="mapping-preview"
    >
      {preview.errors.map((error) => (
        <p key={error} className="m-0 text-[13px] text-err" data-testid="mapping-error">
          {error}
        </p>
      ))}
      {preview.tasks.length > 0 && (
        <>
          <p className="m-0 text-[13px] font-semibold" data-testid="mapping-count">
            {preview.tasks.length} {preview.tasks.length === 1 ? 'task' : 'tasks'}:{' '}
            {counts.map(([status, count]) => `${count} ${STATUS_WORDS[status]}`).join(', ')}
          </p>
          <ul className="m-0 flex max-h-56 list-none flex-col gap-0.5 overflow-y-auto p-0">
            {preview.tasks.slice(0, 40).map((task, index) => (
              <li
                key={`${task.id}-${index}`}
                className="flex gap-2 text-[12.5px]"
                data-testid="mapping-task"
              >
                <span className="w-24 flex-none truncate text-quiet">
                  {STATUS_WORDS[task.status]}
                </span>
                <span className="min-w-0 flex-1 truncate">{task.title}</span>
                {task.steps > 0 && (
                  <span className="flex-none text-quiet">
                    {task.steps} {task.steps === 1 ? 'step' : 'steps'}
                  </span>
                )}
                {task.problems > 0 && (
                  <span className="flex-none text-err" title="Files that could not be read well">
                    {task.problems} to check
                  </span>
                )}
              </li>
            ))}
          </ul>
          {preview.tasks.length > 40 && (
            <p className="m-0 text-[12px] text-quiet">And {preview.tasks.length - 40} more.</p>
          )}
        </>
      )}
    </div>
  )
}

type Choice = 'claude' | 'contract' | 'projects'

const CHOICES: { value: Choice; label: string; detail: string }[] = [
  {
    value: 'claude',
    label: 'Ask Claude to map it',
    detail:
      'A thread reads the repo and writes how its tasks are kept. You preview what it finds before anything is kept.'
  },
  {
    value: 'contract',
    label: 'Task folders',
    detail: 'One folder per task, with plan.md and subtasks/, as in the second brain.'
  },
  {
    value: 'projects',
    label: 'Projects with a README',
    detail: 'One folder per project, its status on a "Status:" line of its README.'
  }
]

function ChoicePicker({
  value,
  onChange
}: {
  value: Choice
  onChange: (choice: Choice) => void
}): React.JSX.Element {
  return (
    <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
      <legend className="mb-1 text-[12.5px] text-quiet">How its tasks are read</legend>
      {CHOICES.map((choice) => (
        <label
          key={choice.value}
          className={`flex cursor-pointer gap-2.5 rounded-lg border px-3 py-2 ${
            value === choice.value ? 'border-ink bg-track' : 'border-hair hover:border-mark'
          }`}
        >
          <input
            type="radio"
            name="reading"
            checked={value === choice.value}
            onChange={() => onChange(choice.value)}
            data-testid={`reading-${choice.value}`}
            className="mt-1"
          />
          <span className="flex flex-col gap-0.5">
            <span className="text-[13px] font-semibold">{choice.label}</span>
            <span className="text-[12px] text-quiet">{choice.detail}</span>
          </span>
        </label>
      ))}
    </fieldset>
  )
}

function Actions({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <div className="flex flex-wrap gap-2">{children}</div>
}

function Note({ text }: { text?: string }): React.JSX.Element | null {
  return text ? (
    <p className="m-0 text-[13px] text-err" data-testid="workspace-error">
      {text}
    </p>
  ) : null
}

function NewForm(): React.JSX.Element {
  const [name, setName] = useState('')
  const [folder, setFolder] = useState('')
  const [choice, setChoice] = useState<Choice>('claude')
  const [note, setNote] = useState<string>()
  const preview = usePreview(folder, choice === 'claude' ? undefined : choice)
  const ready = folder.startsWith('/') && (choice === 'claude' || name.trim() !== '')
  const fail = (error: Error): void => setNote(error.message)
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (!ready) return
        if (choice === 'claude') startMappingThread(folder).catch(fail)
        else createWorkspace(name.trim(), folder, choice).catch(fail)
      }}
    >
      <label className="flex flex-col gap-1 text-[12.5px] text-quiet">
        Folder
        <span className="flex gap-2">
          <input
            value={folder}
            onChange={(event) => setFolder(event.target.value)}
            placeholder="/Users/me/code/project"
            spellCheck={false}
            data-testid="workspace-folder"
            className={`${field} min-w-0 flex-1 font-mono`}
          />
          <button
            type="button"
            className={buttonClass('secondary')}
            onClick={() =>
              void window.api.pickFolder().then((picked) => {
                if (!picked) return
                setFolder(picked)
                if (!name.trim()) setName(folderName(picked))
              })
            }
          >
            Choose…
          </button>
        </span>
      </label>
      <ChoicePicker value={choice} onChange={setChoice} />
      {choice !== 'claude' && (
        <label className="flex flex-col gap-1 text-[12.5px] text-quiet">
          Name
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Side project"
            data-testid="workspace-name"
            className={field}
          />
        </label>
      )}
      {choice !== 'claude' && folder.startsWith('/') && <Preview preview={preview} />}
      <Note text={note} />
      <Actions>
        {choice === 'claude' ? (
          <button
            type="submit"
            disabled={!folder.startsWith('/')}
            className={buttonClass('primary')}
            data-testid="workspace-map"
          >
            Start the mapping thread
          </button>
        ) : (
          <button
            type="submit"
            disabled={!ready || !preview || preview.errors.length > 0}
            className={buttonClass('primary')}
            data-testid="workspace-create"
          >
            Create the workspace
          </button>
        )}
      </Actions>
      {choice === 'claude' && (
        <p className="m-0 text-[12px] text-quiet">
          The thread starts in this workspace, in that folder. When it answers, “Preview” on its
          mapping shows what it finds, and makes the workspace from there.
        </p>
      )}
    </form>
  )
}

/** A mapping written by a thread: what it finds, then a new workspace with it, or the one in front. */
function PreviewForm({ folder, mapping }: { folder: string; mapping: unknown }): React.JSX.Element {
  const [name, setName] = useState(folderName(folder))
  const [note, setNote] = useState<string>()
  const preview = usePreview(folder, mapping)
  const workspace = useApp((s) => s.workspaces.find((w) => w.id === s.workspaceId))
  const sameFolder = useApp((s) => boardOf(s).dir === folder)
  const usable = preview !== undefined && preview.errors.length === 0
  const fail = (error: Error): void => setNote(error.message)
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (usable && name.trim())
          createWorkspace(name.trim(), folder, mapping as MappingChoice).catch(fail)
      }}
    >
      <p className="m-0 font-mono text-[12.5px] text-quiet">{folder}</p>
      <Preview preview={preview} />
      <label className="flex flex-col gap-1 text-[12.5px] text-quiet">
        Name of the new workspace
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          data-testid="workspace-name"
          className={field}
        />
      </label>
      <Note text={note} />
      <Actions>
        <button
          type="submit"
          disabled={!usable || !name.trim()}
          className={buttonClass('primary')}
          data-testid="workspace-create"
        >
          Create the workspace
        </button>
        {sameFolder && workspace && (
          <button
            type="button"
            disabled={!usable}
            className={buttonClass('secondary')}
            onClick={() => setReading(workspace.id, mapping as MappingChoice).catch(fail)}
            data-testid="workspace-use-mapping"
          >
            Use it for {workspace.name}
          </button>
        )}
      </Actions>
    </form>
  )
}

function RenameForm(): React.JSX.Element {
  const current = useApp((s) => s.workspaces.find((w) => w.id === s.workspaceId)?.name ?? '')
  const [name, setName] = useState(current)
  const [note, setNote] = useState<string>()
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        renameWorkspace(name).catch((error: Error) => setNote(error.message))
      }}
    >
      <input
        value={name}
        onChange={(event) => setName(event.target.value)}
        autoFocus
        aria-label="Name of this workspace"
        data-testid="workspace-name"
        className={field}
      />
      <Note text={note} />
      <Actions>
        <button type="submit" className={buttonClass('primary')} data-testid="workspace-rename">
          Rename
        </button>
      </Actions>
    </form>
  )
}

function ReadingForm(): React.JSX.Element {
  const workspace = useApp((s) => s.workspaces.find((w) => w.id === s.workspaceId))
  const folder = useApp((s) => boardOf(s).dir ?? '')
  const [choice, setChoice] = useState<Choice>(
    workspace?.mapping === 'projects'
      ? 'projects'
      : workspace?.mapping === 'custom'
        ? 'claude'
        : 'contract'
  )
  const [note, setNote] = useState<string>()
  const preview = usePreview(folder, choice === 'claude' ? undefined : choice)
  const fail = (error: Error): void => setNote(error.message)
  if (!workspace) return <></>
  if (!folder)
    return (
      <p className="m-0 text-[13px] text-quiet">
        Choose this workspace&apos;s tasks folder on its board first.
      </p>
    )
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (choice === 'claude') startMappingThread(folder).catch(fail)
        else setReading(workspace.id, choice).catch(fail)
      }}
    >
      <p className="m-0 font-mono text-[12.5px] text-quiet">{folder}</p>
      {workspace.mapping === 'custom' && (
        <p className="m-0 text-[12.5px] text-quiet">
          It reads its tasks with a mapping written by Claude. Ask again to change it.
        </p>
      )}
      <ChoicePicker value={choice} onChange={setChoice} />
      {choice !== 'claude' && <Preview preview={preview} />}
      <Note text={note} />
      <Actions>
        <button
          type="submit"
          disabled={choice !== 'claude' && (!preview || preview.errors.length > 0)}
          className={buttonClass('primary')}
          data-testid="workspace-reading-save"
        >
          {choice === 'claude' ? 'Start the mapping thread' : 'Use it'}
        </button>
      </Actions>
    </form>
  )
}

function HideForm(): React.JSX.Element {
  const name = useApp((s) => s.workspaces.find((w) => w.id === s.workspaceId)?.name ?? '')
  const last = useApp((s) => s.workspaces.length <= 1)
  const [note, setNote] = useState<string>()
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-[13.5px] leading-[1.55] text-quiet">
        {name} leaves the switcher and its terminals close. Its threads stay kept, and nothing in
        its folder changes.
      </p>
      <Note text={note} />
      <Actions>
        <button
          type="button"
          disabled={last}
          className={buttonClass('primary')}
          onClick={() => hideWorkspace().catch((error: Error) => setNote(error.message))}
          data-testid="workspace-hide"
        >
          Put {name} away
        </button>
      </Actions>
    </div>
  )
}

const TITLES: Record<Form['kind'], string> = {
  new: 'New workspace',
  rename: 'Rename the workspace',
  reading: 'How this workspace reads its tasks',
  hide: 'Put the workspace away',
  preview: 'Preview the mapping'
}

export function WorkspaceDialog(): React.JSX.Element {
  const dialog = useApp((s) => s.workspaceDialog)
  return (
    <Dialog.Root open={dialog !== null} onOpenChange={(open) => !open && openWorkspaceDialog(null)}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-fade fixed inset-0 z-40 bg-scrim" />
        <Dialog.Content
          data-testid="workspace-dialog"
          className="anim-pop fixed left-1/2 top-[10vh] z-50 flex max-h-[80vh] w-[min(600px,calc(100vw-32px))] -translate-x-1/2 flex-col gap-4 overflow-y-auto rounded-xl border border-hair bg-card p-6 shadow-float"
        >
          <div className="flex items-center justify-between">
            <Dialog.Title className="m-0 text-[20px] font-semibold tracking-[-0.03em]">
              {dialog ? TITLES[dialog.kind] : ''}
            </Dialog.Title>
            <Kbd>esc</Kbd>
          </div>
          <Dialog.Description className="sr-only-text">
            Make, rename or put away a workspace, or change how it reads its tasks.
          </Dialog.Description>
          {dialog?.kind === 'new' && <NewForm />}
          {dialog?.kind === 'rename' && <RenameForm />}
          {dialog?.kind === 'reading' && <ReadingForm />}
          {dialog?.kind === 'hide' && <HideForm />}
          {dialog?.kind === 'preview' && (
            <PreviewForm folder={dialog.folder} mapping={dialog.mapping} />
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
