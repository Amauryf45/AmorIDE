// The keyboard layer. Each shortcut is shown on the button it stands for.
//
//   ⌘K  palette          ⌘N  new thread        ⌘J  next thread that needs me
//   ⌘.  stop the turn    ⌘↵  allow             ⌘⌫  deny
//   Esc closes the window in front (handled where the window is)

import { useEffect } from 'react'
import { nextNeedsYou, openNewThread, showSessions, stop, togglePalette } from './actions'
import { frontOf, useApp } from './store'

/** True when the key goes to a text field that has something in it: it then keeps its usual meaning. */
function typingIn(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement)
    return target.value !== ''
  return target.isContentEditable
}

/** The first plain approval of the thread in its window, with what to answer it. */
function firstApproval(): { threadId: string; requestId: string } | undefined {
  const state = useApp.getState()
  const id = frontOf(state).thread
  const thread = state.threads.find((t) => t.id === id)
  const approval = thread?.approvals.find(
    (a) => a.toolName !== 'AskUserQuestion' && a.toolName !== 'ExitPlanMode'
  )
  return thread && approval ? { threadId: thread.id, requestId: approval.requestId } : undefined
}

export function useShortcuts(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!event.metaKey || event.altKey || event.ctrlKey) {
        // Esc on the unsorted sessions goes back to the dashboard, when nothing else uses it.
        if (
          event.key === 'Escape' &&
          !event.defaultPrevented &&
          frontOf(useApp.getState()).view === 'sessions' &&
          !document.querySelector('[role="dialog"], [role="menu"]')
        ) {
          showSessions(false)
        }
        return
      }
      const state = useApp.getState()
      const key = event.key.toLowerCase()
      if (key === 'k') {
        event.preventDefault()
        togglePalette()
      } else if (key === 'n' && !event.shiftKey) {
        event.preventDefault()
        togglePalette(false)
        openNewThread()
      } else if (key === 'j') {
        event.preventDefault()
        nextNeedsYou()
      } else if (key === '.') {
        const id = frontOf(state).thread
        if (id) {
          event.preventDefault()
          stop(id)
        }
      } else if (key === 'enter' && !typingIn(event.target)) {
        const first = firstApproval()
        if (first) {
          event.preventDefault()
          void window.api.resolveApproval(first.threadId, first.requestId, { allow: true })
        }
      } else if (key === 'backspace' && !typingIn(event.target)) {
        const first = firstApproval()
        if (first) {
          event.preventDefault()
          void window.api.resolveApproval(first.threadId, first.requestId, { allow: false })
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
