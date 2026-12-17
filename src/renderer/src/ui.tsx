// Small pieces every screen uses: shortcut keys, state marks, step blocks, buttons.

import type { CSSProperties, ReactNode } from 'react'
import type { ThreadState } from '../../shared/types'
import { STATE_LABEL } from './model'

export function Kbd({
  children,
  className = ''
}: {
  children: ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <kbd
      className={`rounded-[5px] border border-hair bg-card px-1.5 font-mono text-[11px] font-normal leading-[18px] text-quiet ${className}`}
    >
      {children}
    </kbd>
  )
}

/**
 * The mark of a thread's state. Never colour alone: each state has its own
 * shape, and the word goes beside it wherever there is room.
 */
export function StateGlyph({
  state,
  size = 9
}: {
  state: ThreadState
  size?: number
}): React.JSX.Element {
  const box: CSSProperties = { width: size, height: size, flex: 'none', display: 'inline-block' }
  switch (state) {
    case 'waiting':
      return (
        <span
          aria-hidden="true"
          style={{ ...box, background: 'var(--need)', transform: 'rotate(45deg) scale(.85)' }}
        />
      )
    case 'running':
      return (
        <span
          aria-hidden="true"
          className="anim-pulse"
          style={{ ...box, borderRadius: '50%', background: 'var(--ink)' }}
        />
      )
    case 'background':
      return (
        <span
          aria-hidden="true"
          style={{
            ...box,
            borderRadius: '50%',
            border: '2px solid var(--ink)',
            boxSizing: 'border-box'
          }}
        />
      )
    case 'idle':
      return (
        <span
          aria-hidden="true"
          style={{
            ...box,
            borderRadius: '50%',
            border: '2px solid var(--idle)',
            boxSizing: 'border-box'
          }}
        />
      )
    case 'interrupted':
      return (
        <span
          aria-hidden="true"
          style={{
            ...box,
            borderLeft: '3px solid var(--idle)',
            borderRight: '3px solid var(--idle)',
            boxSizing: 'border-box',
            width: size - 1
          }}
        />
      )
    case 'error':
      return (
        <span
          aria-hidden="true"
          style={{
            ...box,
            width: size + 1,
            background: 'var(--err)',
            clipPath: 'polygon(50% 0, 100% 100%, 0 100%)'
          }}
        />
      )
  }
}

/** The state of a thread with its word: "Needs you" stands out, the rest stays quiet. */
export function StateTag({
  state,
  className = ''
}: {
  state: ThreadState
  className?: string
}): React.JSX.Element {
  const need = state === 'waiting'
  return (
    <span
      className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] font-semibold ${
        need ? 'bg-need-soft text-need-ink' : 'border border-hair text-ink'
      } ${className}`}
      data-state={state}
      data-testid="thread-state"
    >
      <StateGlyph state={state} />
      {STATE_LABEL[state]}
    </span>
  )
}

/** The small square of a task's colour. Empty for a thread with no task. */
export function Swatch({
  color,
  size = 10,
  className = ''
}: {
  color?: string
  size?: number
  className?: string
}): React.JSX.Element {
  return (
    <span
      aria-hidden="true"
      className={`inline-block flex-none rounded-[3px] ${className}`}
      style={{
        width: size,
        height: size,
        boxSizing: 'border-box',
        ...(color ? { background: color } : { border: '1.5px solid var(--idle)' })
      }}
    />
  )
}

export function PlusIcon({ size = 13 }: { size?: number }): React.JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

export function DotsIcon(): React.JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="19" cy="12" r="1.8" />
    </svg>
  )
}

export function SearchIcon(): React.JSX.Element {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  )
}

export function BackIcon(): React.JSX.Element {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M15 6l-6 6 6 6" />
    </svg>
  )
}

/** An arrow out of a box: the link opens in the browser. */
export function ExternalIcon({ size = 10 }: { size?: number }): React.JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="flex-none"
    >
      <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </svg>
  )
}

/** A ticket in Jira: a blue diamond with an open centre, like its mark. */
export function JiraIcon({ size = 12 }: { size?: number }): React.JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="flex-none">
      <path
        fill="#2684ff"
        fillRule="evenodd"
        d="M12 1.5 22.5 12 12 22.5 1.5 12Zm0 6.2L7.7 12l4.3 4.3 4.3-4.3Z"
      />
    </svg>
  )
}

/** A pull request: two branches, one merging into the other. */
export function PullRequestIcon({ size = 12 }: { size?: number }): React.JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="flex-none"
    >
      <circle cx="6" cy="5.5" r="2.5" />
      <circle cx="6" cy="18.5" r="2.5" />
      <circle cx="18" cy="18.5" r="2.5" />
      <path d="M6 8v8M18 16V9.5a3 3 0 0 0-3-3h-4M13 4l-2.5 2.5L13 9" />
    </svg>
  )
}

/** "Try again", next to an error: every error the window shows can be retried (3.6). */
export function RetryButton({
  onRetry,
  testid = 'retry'
}: {
  onRetry: () => void
  testid?: string
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onRetry}
      data-testid={testid}
      className="ml-2 inline-flex h-6 items-center rounded-md border border-err/50 bg-card px-2 align-middle font-sans text-[12px] font-medium text-err hover:border-err"
    >
      Try again
    </button>
  )
}
