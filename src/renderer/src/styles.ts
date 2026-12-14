// Class names and inline styles shared by the screens. No components here.

import type { CSSProperties } from 'react'
import type { BoardStatus } from '../../shared/types'

/**
 * One step of a task drawn as a block. Done: solid. In progress: outlined and
 * tinted. In review: striped. To do: dashed. Dropped: faint and crossed.
 */
export function stepStyle(color: string, status: BoardStatus): CSSProperties {
  const base: CSSProperties = { borderRadius: 3, boxSizing: 'border-box' }
  switch (status) {
    case 'done':
      return { ...base, background: color }
    case 'in-progress':
      return { ...base, background: `${color}26`, border: `1.5px solid ${color}` }
    case 'in-review':
      return {
        ...base,
        border: `1.5px solid ${color}`,
        background: `repeating-linear-gradient(-45deg, ${color} 0 3px, transparent 3px 7px)`
      }
    case 'dropped':
      return {
        ...base,
        border: '1px solid var(--hair)',
        background:
          'linear-gradient(to top right, transparent calc(50% - 1px), var(--mark) 50%, transparent calc(50% + 1px))'
      }
    case 'unknown':
      return { ...base, border: '1px dotted var(--mark)' }
    default:
      return { ...base, border: '1px dashed var(--mark)' }
  }
}

type Tone = 'primary' | 'secondary' | 'ghost'

const TONES: Record<Tone, string> = {
  primary: 'bg-ink text-bg font-semibold hover:opacity-90',
  secondary: 'border border-hair bg-card text-ink font-medium hover:border-mark',
  ghost: 'text-ink hover:bg-track'
}

export function buttonClass(tone: Tone = 'secondary', size: 'sm' | 'md' = 'md'): string {
  const height =
    size === 'sm' ? 'h-7 px-2.5 text-[12.5px] rounded-md' : 'h-9 px-3.5 text-[13px] rounded-lg'
  return `inline-flex items-center gap-2 whitespace-nowrap transition-colors disabled:cursor-default disabled:opacity-40 ${height} ${TONES[tone]}`
}

/** A Radix menu item, in the look of the app. */
export const menuItemClass =
  'flex h-8 cursor-pointer select-none items-center gap-2.5 rounded-md px-2 text-[13px] text-ink outline-none data-[highlighted]:bg-track data-[disabled]:opacity-40'

export const menuContentClass =
  'anim-fade z-50 min-w-[220px] rounded-[10px] border border-hair bg-card p-1.5 shadow-float'
