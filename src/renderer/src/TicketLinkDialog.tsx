import { Dialog } from 'radix-ui'
import { useState } from 'react'
import { setTicketUrl } from './actions'
import { ticketUrlOf, useApp } from './store'
import { buttonClass } from './styles'
import { Kbd } from './ui'

/** The form, opened from the app's ⋯ menu, that says how a ticket id becomes a link. */
function TicketLinkForm(): React.JSX.Element {
  const current = useApp(ticketUrlOf)
  const workspace = useApp((s) => s.workspaces.find((w) => w.id === s.workspaceId)?.name ?? '')
  const [draft, setDraft] = useState(current ?? '')
  const [note, setNote] = useState<string>()
  const close = (): void => useApp.setState({ editingTicketUrl: false })
  const save = (pattern: string): void => {
    setTicketUrl(pattern).then(close, (error: Error) => setNote(error.message))
  }
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        save(draft)
      }}
    >
      <p className="m-0 text-[13.5px] leading-[1.55] text-quiet">
        In the {workspace} workspace, a task&apos;s ticket id (its <code>jira</code> field) becomes
        a link with this address. Write <code className="text-ink">{'{id}'}</code> where the id
        goes.
      </p>
      <input
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value)
          setNote(undefined)
        }}
        placeholder="https://your-site.atlassian.net/browse/{id}"
        aria-label="Ticket link"
        data-testid="ticket-url-input"
        autoFocus
        spellCheck={false}
        className="h-10 rounded-lg border border-hair bg-card px-3 font-mono text-[13px] outline-none focus:border-ink"
      />
      {note && (
        <p className="m-0 text-[13px] text-err" data-testid="ticket-url-error">
          {note}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" className={buttonClass('primary')} data-testid="ticket-url-save">
          Save
        </button>
        {current && (
          <button type="button" className={buttonClass('ghost')} onClick={() => save('')}>
            Remove the link
          </button>
        )}
      </div>
    </form>
  )
}

export function TicketLinkDialog(): React.JSX.Element {
  const open = useApp((s) => s.editingTicketUrl)
  return (
    <Dialog.Root open={open} onOpenChange={(next) => useApp.setState({ editingTicketUrl: next })}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-fade fixed inset-0 z-40 bg-scrim" />
        <Dialog.Content
          data-testid="ticket-url-dialog"
          className="anim-pop fixed left-1/2 top-[16vh] z-50 flex w-[min(520px,calc(100vw-32px))] -translate-x-1/2 flex-col gap-4 rounded-xl border border-hair bg-card p-6 shadow-float"
        >
          <div className="flex items-center justify-between">
            <Dialog.Title className="m-0 text-[20px] font-semibold tracking-[-0.03em]">
              Ticket link
            </Dialog.Title>
            <Kbd>esc</Kbd>
          </div>
          <Dialog.Description className="sr-only-text">
            The web address a ticket id becomes in this workspace.
          </Dialog.Description>
          {open && <TicketLinkForm />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
