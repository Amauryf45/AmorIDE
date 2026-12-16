// A command from a thread with `<KEY>` placeholders: a field per placeholder,
// filled just before the command is typed into a terminal. The values live in
// this form only, while it is open: never stored, never logged, never sent to
// Claude. Once typed, the shell keeps the line in its history like any other.

import { Dialog } from 'radix-ui'
import { useState } from 'react'
import { fillPlaceholders, placeholdersIn } from './placeholders'
import { typeCommand } from './terminal-actions'
import { useApp } from './store'
import { buttonClass } from './styles'
import { Kbd } from './ui'

/** Values that look secret are hidden as they are typed. */
const SECRET = /TOKEN|SECRET|PASSWORD|PASS|KEY|CREDENTIAL|AUTH/

function Form({
  command,
  cwd,
  threadId
}: {
  command: string
  cwd: string
  threadId?: string
}): React.JSX.Element {
  const keys = placeholdersIn(command)
  const [values, setValues] = useState<Record<string, string>>({})
  const [note, setNote] = useState<string>()
  const close = (): void => useApp.setState({ pendingCommand: null })
  const ready = keys.every((key) => (values[key] ?? '') !== '')
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (!ready) return
        const filled = fillPlaceholders(command, values)
        // The form, and the values with it, are gone before the command is typed.
        close()
        typeCommand(filled, cwd, threadId).catch((error: Error) => setNote(error.message))
      }}
    >
      <pre className="m-0 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg border border-hair bg-side p-3 font-mono text-[12px]">
        {command}
      </pre>
      {keys.map((key, index) => (
        <label key={key} className="flex flex-col gap-1 text-[12.5px] text-quiet">
          <span className="font-mono">{`<${key}>`}</span>
          <input
            type={SECRET.test(key) ? 'password' : 'text'}
            autoFocus={index === 0}
            autoComplete="off"
            spellCheck={false}
            value={values[key] ?? ''}
            onChange={(event) => setValues((v) => ({ ...v, [key]: event.target.value }))}
            data-testid="placeholder-input"
            data-key={key}
            className="h-9 rounded-lg border border-hair bg-card px-3 font-mono text-[13px] text-ink outline-none focus:border-ink"
          />
        </label>
      ))}
      <p className="m-0 text-[12px] text-quiet">
        The values are typed into the terminal and kept nowhere else. Nothing runs until you press
        Enter there.
      </p>
      {note && <p className="m-0 text-[13px] text-err">{note}</p>}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={!ready}
          className={buttonClass('primary')}
          data-testid="placeholder-send"
        >
          Type into the terminal
        </button>
        <button type="button" onClick={close} className={buttonClass('ghost')}>
          Cancel
        </button>
      </div>
    </form>
  )
}

export function PlaceholderDialog(): React.JSX.Element {
  const pending = useApp((s) => s.pendingCommand)
  return (
    <Dialog.Root
      open={pending !== null}
      onOpenChange={(open) => !open && useApp.setState({ pendingCommand: null })}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="anim-fade fixed inset-0 z-40 bg-scrim" />
        <Dialog.Content
          data-testid="placeholder-dialog"
          className="anim-pop fixed left-1/2 top-[14vh] z-50 flex w-[min(560px,calc(100vw-32px))] -translate-x-1/2 flex-col gap-4 rounded-xl border border-hair bg-card p-6 shadow-float"
        >
          <div className="flex items-center justify-between">
            <Dialog.Title className="m-0 text-[20px] font-semibold tracking-[-0.03em]">
              Fill in the command
            </Dialog.Title>
            <Kbd>esc</Kbd>
          </div>
          <Dialog.Description className="sr-only-text">
            A value for each placeholder of the command, before it is typed into a terminal.
          </Dialog.Description>
          {pending && (
            <Form command={pending.command} cwd={pending.cwd} threadId={pending.threadId} />
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
