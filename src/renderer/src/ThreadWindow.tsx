import { ThreadTerminal } from './ThreadTerminal'
import { Dialog } from 'radix-ui'
import { useEffect } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { closeNewThread, hideThread, stopTask, togglePalette, wakeThread } from './actions'
import { ApprovalCard } from './Approvals'
import { colorOf } from './colors'
import { Composer } from './Composer'
import { Conversation } from './Conversation'
import { modeAfterPlan } from './model'
import { colorsOf, frontOf, useApp } from './store'
import { TaskPanel } from './TaskPanel'
import { ThreadHeader } from './ThreadHeader'

/** What the thread waits on me for, docked above the message box. */
function Approvals({ id }: { id: string }): React.JSX.Element | null {
  const t = useApp(
    useShallow((s) => {
      const thread = s.threads.find((x) => x.id === id)!
      return { approvals: thread.approvals, cwd: thread.cwd, after: modeAfterPlan(thread) }
    })
  )
  if (t.approvals.length === 0) return null
  return (
    <div className="flex max-h-[55vh] flex-col gap-2 overflow-y-auto px-5 pt-1">
      {t.approvals.map((approval) => (
        <ApprovalCard
          key={approval.requestId}
          approval={approval}
          cwd={t.cwd}
          modeAfterPlan={t.after}
          onDecide={(decision) => void window.api.resolveApproval(id, approval.requestId, decision)}
        />
      ))}
    </div>
  )
}

/** The subagents and background commands of the thread, beside the conversation. */
function Alongside({ id }: { id: string }): React.JSX.Element | null {
  const tasks = useApp((s) => s.threads.find((x) => x.id === id)!.tasks)
  const todos = useApp((s) => s.threads.find((x) => x.id === id)!.todos)
  if (tasks.length === 0 && todos.length === 0) return null
  return <TaskPanel tasks={tasks} todos={todos} onStop={(taskId) => stopTask(id, taskId)} />
}

function ThreadBody({ id }: { id: string }): React.JSX.Element {
  const t = useApp(
    useShallow((s) => {
      const thread = s.threads.find((x) => x.id === id)!
      return {
        loaded: thread.loaded,
        state: thread.state,
        changedOutside: thread.changedOutside,
        openError: s.openErrors[id],
        color: thread.taskId ? colorOf(thread.taskId, colorsOf(s)) : undefined
      }
    })
  )

  // A thread kept from an earlier run opens when it comes up. One that was
  // interrupted waits for Resume, one whose session changed outside waits for
  // "Open it here", and one that failed waits for "Try again".
  const shouldWake =
    !t.loaded && t.state !== 'interrupted' && t.changedOutside === undefined && !t.openError
  useEffect(() => {
    if (shouldWake) void wakeThread(id, false)
  }, [id, shouldWake])

  return (
    <>
      <div
        aria-hidden="true"
        className="h-[5px] flex-none"
        style={{ background: t.color ?? 'var(--mark)' }}
      />
      <ThreadHeader id={id} />
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <Conversation id={id} />
          <Approvals id={id} />
          <Composer key={id} id={id} />
          <ThreadTerminal id={id} />
        </div>
        <Alongside id={id} />
      </div>
    </>
  )
}

/**
 * A thread as one floating window over the dashboard. Esc and a click outside
 * close it, except while the "/" menu, the task question or a rename has a use
 * for Esc.
 */
export function ThreadWindow(): React.JSX.Element {
  const id = useApp((s) => {
    const open = frontOf(s).thread
    return open && s.threads.some((t) => t.id === open && t.workspaceId === s.workspaceId)
      ? open
      : undefined
  })
  return (
    <Dialog.Root open={id !== undefined} onOpenChange={(next) => !next && hideThread()}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-fade fixed inset-0 z-30 bg-scrim" />
        <Dialog.Content
          aria-describedby={undefined}
          data-testid="thread-window"
          data-thread-id={id}
          onEscapeKeyDown={(event) => {
            const target = event.target instanceof HTMLElement ? event.target : null
            if (target?.closest('[data-keeps-escape="true"]')) {
              event.preventDefault()
              return
            }
            // A form or the palette opening above this window can miss an Esc
            // pressed in its first moments: the Esc is theirs, not this window's.
            const { newThread, palette } = useApp.getState()
            if (newThread || palette) {
              event.preventDefault()
              if (newThread) closeNewThread()
              if (palette) togglePalette(false)
            }
          }}
          onOpenAutoFocus={(event) => {
            // The message box takes the focus, not the first button of the header.
            const box = (
              event.currentTarget as HTMLElement | null
            )?.querySelector<HTMLTextAreaElement>('[data-testid="composer-input"]')
            if (box && !box.closest('[hidden]')) {
              event.preventDefault()
              box.focus()
            }
          }}
          className="anim-pop fixed left-1/2 top-7 bottom-7 z-30 flex w-[min(1440px,calc(100vw-64px))] -translate-x-1/2 flex-col overflow-hidden rounded-xl border border-hair bg-card shadow-float"
        >
          {id && <ThreadBody key={id} id={id} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
