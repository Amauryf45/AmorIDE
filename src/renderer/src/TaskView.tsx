import { DropdownMenu } from 'radix-ui'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  backToBoard,
  openNewThread,
  openTaskFolder,
  readTaskFile,
  reasonOf,
  selectStep,
  setTaskColor
} from './actions'
import { PALETTE, colorOf, defaultColor, inPalette } from './colors'
import { Prose } from './Prose'
import { boardOf, colorsOf, frontOf, ticketUrlOf, useApp } from './store'
import { TASK_STATUS_LABEL, prLabel, ticketKey, ticketLink } from './tasks-model'
import { BackIcon, DotsIcon, JiraIcon, Kbd, PlusIcon, PullRequestIcon, RetryButton } from './ui'
import { buttonClass, menuContentClass, menuItemClass, stepStyle } from './styles'

/** True when an open dialog or menu should get Esc instead of the task view. */
function escapeTakenElsewhere(target: EventTarget | null): boolean {
  if (document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) return true
  return target instanceof HTMLElement && target.closest('[data-keeps-escape="true"]') !== null
}

function StepsIcon(): React.JSX.Element {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M4 6h16M4 12h16M4 18h10" />
    </svg>
  )
}

const chipClass =
  'inline-flex h-6 items-center gap-1.5 rounded-md border border-hair bg-card px-2 font-mono text-[11.5px] text-quiet hover:border-mark hover:text-ink'

/** A pull request, opened in the browser. */
function PrLink({ url, testId = 'step-pr' }: { url: string; testId?: string }): React.JSX.Element {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      title={url}
      data-testid={testId}
      className={chipClass}
    >
      <PullRequestIcon />
      {prLabel(url)}
    </a>
  )
}

/** The colour of a task, behind its ⋯ menu, with the other settings of the task. */
function TaskMenu({
  taskId,
  folder,
  color
}: {
  taskId: string
  folder: string
  color: string
}): React.JSX.Element {
  // The system colour picker lives outside the menu: the menu closes when the picker opens.
  const pickerRef = useRef<HTMLInputElement>(null)
  const [note, setNote] = useState<string>()
  const changed = color !== defaultColor(taskId)
  return (
    <div className="relative flex flex-col items-end">
      <input
        ref={pickerRef}
        type="color"
        value={color}
        onChange={(event) => void setTaskColor(taskId, event.target.value)}
        aria-label="Any colour for this task"
        tabIndex={-1}
        className="pointer-events-none absolute right-0 top-8 size-0 opacity-0"
      />
      <DropdownMenu.Root>
        <DropdownMenu.Trigger
          aria-label="Task settings"
          data-testid="task-menu"
          className="grid size-8 place-items-center rounded-[7px] border border-hair bg-card text-ink hover:border-mark data-[state=open]:border-mark data-[state=open]:bg-track"
        >
          <DotsIcon />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={6}
            className={`${menuContentClass} w-[288px]`}
          >
            <DropdownMenu.Label className="px-2 pb-2 pt-1.5 text-[12px] font-semibold text-quiet">
              Colour
            </DropdownMenu.Label>
            <DropdownMenu.RadioGroup
              value={color}
              onValueChange={(value) => void setTaskColor(taskId, value)}
              className="flex flex-wrap gap-1.5 px-2 pb-2.5"
              aria-label="Colour of this task"
            >
              {PALETTE.map((entry) => {
                const on = entry.hex === color
                return (
                  <DropdownMenu.RadioItem
                    key={entry.hex}
                    value={entry.hex}
                    onSelect={(event) => event.preventDefault()}
                    aria-label={
                      entry.hex === defaultColor(taskId) ? `${entry.name} (default)` : entry.name
                    }
                    title={entry.name}
                    data-testid="task-color"
                    className="grid size-[22px] cursor-pointer place-items-center rounded-[5px] outline-none data-[highlighted]:ring-2 data-[highlighted]:ring-mark"
                    style={{
                      background: entry.hex,
                      boxShadow: on
                        ? '0 0 0 2px var(--card), 0 0 0 3.5px var(--ink)'
                        : 'inset 0 0 0 1px rgb(0 0 0 / .08)'
                    }}
                  >
                    {on && (
                      <svg
                        width="11"
                        height="11"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="#fff"
                        strokeWidth="3.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="m5 12 5 5 9-10" />
                      </svg>
                    )}
                  </DropdownMenu.RadioItem>
                )
              })}
            </DropdownMenu.RadioGroup>
            <DropdownMenu.Item
              className={menuItemClass}
              onSelect={() => setTimeout(() => pickerRef.current?.click(), 0)}
            >
              <span
                aria-hidden="true"
                className="size-3.5 rounded-full"
                style={{
                  background:
                    'conic-gradient(#e5383b, #ff5a1f, #5faf00, #00a88f, #0098d4, #2f5bff, #8b3dff, #f0308a, #e5383b)',
                  boxShadow: inPalette(color)
                    ? 'none'
                    : '0 0 0 2px var(--card), 0 0 0 3.5px var(--ink)'
                }}
              />
              Any colour…
            </DropdownMenu.Item>
            {changed && (
              <DropdownMenu.Item
                className={menuItemClass}
                onSelect={() => void setTaskColor(taskId, null)}
                data-testid="task-color-reset"
              >
                <span aria-hidden="true" className="size-3.5" />
                Back to the default colour
              </DropdownMenu.Item>
            )}
            <DropdownMenu.Separator className="my-1.5 h-px bg-hair" />
            <DropdownMenu.Item
              className={menuItemClass}
              onSelect={() =>
                openTaskFolder(folder).catch((error: unknown) => setNote(reasonOf(error)))
              }
            >
              Open the task folder
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={menuItemClass}
              onSelect={() => void navigator.clipboard.writeText(taskId)}
            >
              Copy the task id
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {note && (
        <p className="absolute right-0 top-10 m-0 w-[260px] rounded-md bg-err-soft px-2 py-1 text-[12px] text-err">
          {note}
        </p>
      )}
    </div>
  )
}

// How long the pointer rests on the rail before the steps open, and how long
// it may stray off them before they close: long enough to forgive a slip.
const OPEN_DELAY = 70
const CLOSE_DELAY = 220
// The rail grows into the list of steps, and its blocks travel to the start of their rows.
const GROW_MS = 340
const SHRINK_MS = 220
const EASE = 'cubic-bezier(0.2, 0.85, 0.2, 1)'
// The blocks move on a softer curve, so the eye can follow each one to its row.
const TRAVEL_MS = 420
const TRAVEL_EASE = 'cubic-bezier(0.55, 0, 0.2, 1)'
const RAIL_WIDTH = 44

function reducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** The transform that lays an element at `to` exactly over `from`, from its top left corner. */
function over(from: DOMRect, to: DOMRect): string {
  return `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`
}

/**
 * Fades what is not a travelling block: elements marked `data-fade="text"`
 * fade as a whole, and those marked `data-fade="frame"` only lose their
 * border and background, so the block inside them stays visible. Elements
 * marked `data-fade="ghost"` stand in for the rail and fade the other way.
 */
function fades(nav: HTMLElement, way: 'in' | 'out'): Animation[] {
  const clear = { borderColor: 'transparent', backgroundColor: 'transparent' }
  const timing: KeyframeAnimationOptions =
    way === 'in'
      ? { duration: 200, delay: 200, easing: 'ease', fill: 'backwards' }
      : { duration: 110, easing: 'ease', fill: 'forwards' }
  return [
    ...[...nav.querySelectorAll<HTMLElement>('[data-fade="text"]')].map((element) =>
      element.animate(
        way === 'in' ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }],
        timing
      )
    ),
    // What stood in for the rail goes as the list comes, and comes back as it goes.
    ...[...nav.querySelectorAll<HTMLElement>('[data-fade="ghost"]')].map((element) =>
      element.animate(
        way === 'in' ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 0 }, { opacity: 1 }],
        way === 'in'
          ? { duration: 150, easing: 'ease' }
          : { duration: 150, delay: 70, easing: 'ease', fill: 'both' }
      )
    ),
    // A single keyframe: the other end is the element's own border and background.
    ...[...nav.querySelectorAll<HTMLElement>('[data-fade="frame"]')].map((element) =>
      element.animate([{ ...clear, offset: way === 'in' ? 0 : 1 }], timing)
    )
  ]
}

/**
 * A task opened from the dashboard, on an opaque sheet. The document takes
 * the sheet: the plan, or the file of the selected step. A rail, fixed on the
 * left, shows a block per step. Resting the pointer on it grows the rail into
 * the list of steps: each block travels to the square at the start of its
 * step's row. The list closes once a step is picked or the pointer leaves.
 * Selecting a step also narrows the thread dock to it. The task's title stays
 * at the top while the document scrolls.
 */
export function TaskView(): React.JSX.Element | null {
  const front = useApp(useShallow((s) => ({ task: frontOf(s).task, step: frontOf(s).step })))
  const board = useApp(boardOf)
  const task = board.tasks.find((t) => t.folder === front.task)
  const color = useApp((s) => (task ? colorOf(task.id, colorsOf(s)) : '#000000'))
  const ticketPattern = useApp(ticketUrlOf)
  const counts = useApp(
    useShallow((s) =>
      task
        ? task.subtasks.map(
            (step) =>
              s.threads.filter(
                (t) =>
                  t.workspaceId === s.workspaceId && t.taskId === task.id && t.stepId === step.id
              ).length
          )
        : []
    )
  )
  const [doc, setDoc] = useState<{ key: string; text?: string; error?: string }>()
  /** Counts "Try again" on a file that could not be read: each reads it once more. */
  const [attempt, setAttempt] = useState(0)
  const [stepsOpen, setStepsOpen] = useState(false)
  // True while the list shrinks back into the rail: it stays on screen until then.
  const [closing, setClosing] = useState(false)
  const [compact, setCompact] = useState(false)
  /** The task whose spec shows instead of its plan. Another task opens on its plan. */
  const [specOf, setSpecOf] = useState<string>()
  const setSpecShown = (shown: boolean): void => setSpecOf(shown ? front.task : undefined)
  const stepsOpenRef = useRef(false)
  const hoverOpened = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const docRef = useRef<HTMLDivElement>(null)
  const navRef = useRef<HTMLElement>(null)
  const railBlocks = useRef<(HTMLSpanElement | null)[]>([])
  const squares = useRef<(HTMLSpanElement | null)[]>([])
  const running = useRef<Animation[]>([])

  const step = task?.subtasks.find((s) => s.id === front.step)
  const spec = !step && specOf === front.task ? task?.specFile : undefined
  const file = step ? step.file : (spec ?? task?.entryFile)
  const folder = task?.folder
  const key = `${folder}/${file}`

  const setOpen = useCallback((open: boolean): void => {
    if (open === stepsOpenRef.current) return
    stepsOpenRef.current = open
    setStepsOpen(open)
    setClosing(!open && !reducedMotion())
  }, [])

  useEffect(() => () => clearTimeout(timer.current), [])

  // Opening: the list grows out of the rail and each block travels to its row.
  // The rest (text, row borders, the selected row's frame) fades in once the
  // blocks are nearly there, so nothing else is caught half-revealed.
  useLayoutEffect(() => {
    const nav = navRef.current
    if (!stepsOpen || !nav) return
    running.current.forEach((animation) => animation.cancel())
    running.current = []
    // The selected step opens at the top of the list, or as high as it can go.
    const list = nav.querySelector<HTMLElement>('[data-steps-list]')
    const picked = nav.querySelector<HTMLElement>('[data-testid="subtask"][aria-pressed="true"]')
    if (list) {
      list.scrollTop = 0
      if (picked)
        list.scrollTop = picked.getBoundingClientRect().top - list.getBoundingClientRect().top - 12
    }
    if (reducedMotion()) return
    const animations = [
      nav.animate(
        [{ clipPath: `inset(0 calc(100% - ${RAIL_WIDTH}px) 0 0)` }, { clipPath: 'inset(0 0 0 0)' }],
        { duration: GROW_MS, easing: EASE }
      ),
      ...fades(nav, 'in')
    ]
    const ink = getComputedStyle(nav).getPropertyValue('--ink')
    squares.current.forEach((square, index) => {
      const block = railBlocks.current[index]
      if (!square || !block) return
      const from = over(block.getBoundingClientRect(), square.getBoundingClientRect())
      // The selected block keeps its frame on the way, and hands it to its row.
      const frame = square.dataset.picked === 'true'
      animations.push(
        square.animate(
          [
            { transform: from, outlineColor: frame ? ink : 'transparent' },
            { transform: 'none', outlineColor: 'transparent' }
          ],
          { duration: TRAVEL_MS, easing: TRAVEL_EASE }
        )
      )
    })
    running.current = animations
  }, [stepsOpen])

  // Closing: the same way back into the rail, then the list goes.
  useLayoutEffect(() => {
    const nav = navRef.current
    if (!closing || !nav) return
    running.current.forEach((animation) => animation.cancel())
    const options = { duration: SHRINK_MS, easing: EASE, fill: 'forwards' as const }
    const animations = [
      nav.animate(
        [{ clipPath: 'inset(0 0 0 0)' }, { clipPath: `inset(0 calc(100% - ${RAIL_WIDTH}px) 0 0)` }],
        options
      ),
      ...fades(nav, 'out')
    ]
    const ink = getComputedStyle(nav).getPropertyValue('--ink')
    squares.current.forEach((square, index) => {
      const block = railBlocks.current[index]
      if (!square || !block) return
      const to = over(block.getBoundingClientRect(), square.getBoundingClientRect())
      const frame = square.dataset.picked === 'true'
      animations.push(
        square.animate(
          [
            { transform: 'none', outlineColor: 'transparent' },
            { transform: to, outlineColor: frame ? ink : 'transparent' }
          ],
          options
        )
      )
    })
    running.current = animations
    let current = true
    Promise.all(animations.map((animation) => animation.finished)).then(
      () => current && setClosing(false),
      // Cancelled: the list opened again before it was gone.
      () => undefined
    )
    return () => {
      current = false
    }
  }, [closing])

  // The plan, or the file of the selected step. Read again when the board changes: it may be what changed.
  useEffect(() => {
    if (!folder || !file) return
    let current = true
    readTaskFile(folder, file).then(
      (text) => current && setDoc({ key: `${folder}/${file}`, text }),
      (error: unknown) => current && setDoc({ key: `${folder}/${file}`, error: reasonOf(error) })
    )
    return () => {
      current = false
    }
  }, [folder, file, board, attempt])

  // Another document starts at its top.
  useEffect(() => {
    docRef.current?.scrollTo({ top: 0 })
  }, [key])

  // Esc closes the steps first, then goes back to the dashboard,
  // unless a window, a menu or a box has a use for it.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      // A window or menu that closed on this Esc marks it as used.
      if (event.key !== 'Escape' || event.defaultPrevented || escapeTakenElsewhere(event.target))
        return
      if (useApp.getState().newThread || useApp.getState().palette) return
      if (stepsOpenRef.current) setOpen(false)
      else backToBoard()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setOpen])

  if (!task) return null
  const shown = doc?.key === key ? doc : undefined
  const { done, total } = task.progress
  const prs = step ? step.prs : task.prs

  const later = (open: boolean, delay: number): void => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      if (open && !stepsOpenRef.current) hoverOpened.current = true
      setOpen(open)
    }, delay)
  }
  const close = (): void => {
    clearTimeout(timer.current)
    setOpen(false)
  }
  // A click right after the pointer opened the steps keeps them open; otherwise it toggles.
  const clickRail = (): void => {
    clearTimeout(timer.current)
    if (stepsOpen && hoverOpened.current) hoverOpened.current = false
    else {
      hoverOpened.current = false
      setOpen(!stepsOpen)
    }
  }
  const pick = (id: string | undefined, showSpec = false): void => {
    selectStep(id)
    setSpecShown(showSpec)
    close()
  }
  // The title shrinks once the document scrolls, and grows back near the top.
  // The gap between the two thresholds keeps it from flickering at the edge.
  const onScroll = (): void => {
    const top = docRef.current?.scrollTop ?? 0
    if (!compact && top > 48) setCompact(true)
    else if (compact && top < 8) setCompact(false)
  }

  return (
    <>
      {/* The dashboard does not show through around the sheet. */}
      <div aria-hidden="true" className="absolute inset-0 z-10 bg-bg" />
      <section
        aria-label={`${task.id}: ${task.title}`}
        data-testid="task-detail"
        className="anim-zoom absolute inset-4 z-10 flex flex-col overflow-hidden rounded-xl border border-hair bg-card shadow-float"
        style={{ transformOrigin: 'center 30%' }}
      >
        <div aria-hidden="true" className="h-1.5 flex-none" style={{ background: color }} />

        <header className="flex flex-none flex-wrap items-center gap-2.5 border-b border-hair px-4 py-3">
          <button
            type="button"
            onClick={backToBoard}
            data-testid="task-back"
            className={buttonClass('ghost', 'sm')}
          >
            <BackIcon />
            All tasks
            <Kbd>esc</Kbd>
          </button>
          <span className="flex-1" />
          <button
            type="button"
            onClick={() => openNewThread({ task: task.id, step: step?.id ?? null })}
            data-testid="start-on-task"
            className={buttonClass('primary', 'sm')}
          >
            <PlusIcon />
            {step ? `Start a thread on step ${step.id}` : 'Start a thread on this task'}
          </button>
          <TaskMenu taskId={task.id} folder={task.folder} color={color} />
        </header>

        <div className="relative flex min-h-0 flex-1">
          {stepsOpen && (
            <button
              type="button"
              aria-label="Close the steps"
              tabIndex={-1}
              onClick={close}
              className="anim-fade absolute inset-0 z-10 cursor-default bg-scrim/20"
            />
          )}

          {total > 0 && (
            <div
              className="relative z-20 flex flex-none"
              onMouseEnter={() => later(true, OPEN_DELAY)}
              onMouseLeave={() => later(false, CLOSE_DELAY)}
            >
              <button
                type="button"
                onClick={clickRail}
                aria-expanded={stepsOpen}
                aria-label={`Steps, ${done} of ${total} done`}
                title="Steps"
                data-testid="steps-toggle"
                className="flex w-11 flex-col items-center gap-2.5 border-r border-hair bg-card pb-4 pt-3.5 text-quiet hover:text-ink"
              >
                <StepsIcon />
                <span className="font-mono text-[10.5px] leading-none" data-testid="task-progress">
                  {done}/{total}
                </span>
                <span aria-hidden="true" className="flex min-h-0 w-3 flex-1 flex-col gap-[3px]">
                  {task.subtasks.map((s, index) => (
                    <span
                      key={s.file}
                      ref={(element) => {
                        railBlocks.current[index] = element
                      }}
                      className="max-h-7 min-h-[3px] flex-1"
                      style={{
                        ...stepStyle(color, s.status),
                        outline: s.id === front.step ? '2px solid var(--ink)' : undefined,
                        outlineOffset: 1.5
                      }}
                    />
                  ))}
                </span>
              </button>

              {/* The rail grown into the list: it opens over the rail, from the rail's width. */}
              {(stepsOpen || closing) && (
                <nav
                  ref={navRef}
                  aria-label="Steps"
                  data-testid="steps-menu"
                  className={`absolute bottom-0 left-0 top-0 flex w-[484px] max-w-[calc(100vw-100px)] flex-col overflow-hidden border-r border-hair bg-card shadow-float ${
                    stepsOpen ? '' : 'pointer-events-none'
                  }`}
                >
                  {/* The rail's count, where the rail shows it: it fades as the list takes over. */}
                  <span
                    aria-hidden="true"
                    data-fade="ghost"
                    className="absolute left-0 top-[39px] w-[43px] text-center font-mono text-[10.5px] leading-none text-quiet opacity-0"
                  >
                    {done}/{total}
                  </span>
                  {/* Exactly where the rail draws its icon (the rail is 43px inside its border), so it does not move as the list comes and goes. */}
                  <div className="relative flex-none pl-[39px] pr-4 pt-3.5 text-[12px] leading-[15px] text-quiet">
                    <span aria-hidden="true" className="absolute left-[14px] top-[14px] flex">
                      <StepsIcon />
                    </span>
                    <span data-fade="text">
                      {done} of {total} steps done · picking one shows its file and only its threads
                    </span>
                  </div>
                  {/* Only the steps scroll: the header stays lined up with the rail. */}
                  <div
                    data-steps-list
                    className="relative flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-4 pb-4 pt-3 [&>*]:flex-none"
                  >
                    <button
                      type="button"
                      aria-pressed={!step && !spec}
                      onClick={() => pick(undefined)}
                      data-testid="step-plan"
                      data-fade="text"
                      className={`flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-[14px] font-medium ${
                        step || spec
                          ? 'border border-hair hover:border-mark'
                          : 'border-[1.5px] border-ink bg-track'
                      }`}
                    >
                      Plan
                      {task.entryFile && (
                        <span className="font-mono text-[12px] font-normal text-quiet">
                          {task.entryFile === '.'
                            ? task.folder.slice(task.folder.lastIndexOf('/') + 1)
                            : task.entryFile}
                        </span>
                      )}
                    </button>
                    {task.specFile && (
                      <button
                        type="button"
                        aria-pressed={Boolean(spec)}
                        onClick={() => pick(undefined, true)}
                        data-testid="step-spec"
                        data-fade="text"
                        className={`flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-[14px] font-medium ${
                          spec
                            ? 'border-[1.5px] border-ink bg-track'
                            : 'border border-hair hover:border-mark'
                        }`}
                      >
                        Spec
                        <span className="font-mono text-[12px] font-normal text-quiet">
                          {task.specFile}
                        </span>
                      </button>
                    )}
                    {task.subtasks.map((s, index) => {
                      const picked = s.id === front.step
                      const count = counts[index] ?? 0
                      return (
                        <div key={s.file} className="relative">
                          <button
                            type="button"
                            aria-pressed={picked}
                            onClick={() => pick(s.id)}
                            data-testid="subtask"
                            data-fade="frame"
                            data-status={s.status}
                            className={`flex w-full items-start gap-3 rounded-lg py-2.5 pl-3 text-left ${
                              s.prs.length > 0 ? 'pr-24' : 'pr-3'
                            } ${
                              picked
                                ? 'border-[1.5px] border-ink bg-track'
                                : 'border border-hair bg-card hover:border-mark'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              ref={(element) => {
                                squares.current[index] = element
                              }}
                              className="mt-0.5 size-4 flex-none"
                              data-picked={picked}
                              style={{
                                ...stepStyle(color, s.status),
                                transformOrigin: 'top left',
                                outline: '2px solid transparent',
                                outlineOffset: 1.5
                              }}
                            />
                            <span data-fade="text" className="flex min-w-0 flex-1 flex-col gap-0.5">
                              <span className="text-[14px] font-medium leading-[1.35] tracking-[-0.01em]">
                                {s.title}
                              </span>
                              <span className="text-[12px] text-quiet">
                                <span className="font-mono">{s.id}</span> ·{' '}
                                {TASK_STATUS_LABEL[s.status]} ·{' '}
                                {count === 0
                                  ? 'no thread'
                                  : count === 1
                                    ? '1 thread'
                                    : `${count} threads`}
                              </span>
                              {s.problems.map((problem, i) => (
                                <span key={i} className="text-[12px] text-err">
                                  {problem}
                                </span>
                              ))}
                            </span>
                          </button>
                          {/* Beside the row, not in it: a link opens the browser, the row opens the step. */}
                          {s.prs.length > 0 && (
                            <span
                              data-fade="text"
                              className="absolute right-2.5 top-2.5 flex flex-col items-end gap-1"
                            >
                              {s.prs.map((url) => (
                                <PrLink key={url} url={url} />
                              ))}
                            </span>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </nav>
              )}
            </div>
          )}

          <div
            ref={docRef}
            onScroll={onScroll}
            data-testid="task-document"
            className="relative min-w-0 flex-1 overflow-y-auto"
          >
            {/* The task's title and ticket stay at the top while the document scrolls. */}
            <div
              data-testid="task-title-bar"
              data-compact={compact}
              className={`sticky top-0 z-[5] border-b bg-card transition-colors ${
                compact ? 'border-hair' : 'border-transparent'
              }`}
            >
              <div
                className={`mx-auto flex max-w-[820px] flex-col px-10 transition-[padding] ${
                  compact ? 'gap-0.5 py-2.5' : 'gap-2 pb-3 pt-8'
                }`}
              >
                <span className="font-mono text-[12px] text-quiet">
                  {task.id} · {TASK_STATUS_LABEL[task.status]}
                  {(task.format === 'legacy' && task.status !== 'unknown') ||
                  (task.format === 'mapped' && !task.statusText && task.subtasks.length > 0)
                    ? ' (from its steps)'
                    : ''}
                  {task.statusText && !compact ? ` · “${task.statusText}”` : ''}
                  {task.updated ? ` · updated ${task.updated}` : ''}
                </span>
                <h2
                  className={`m-0 font-semibold transition-[font-size] ${
                    compact
                      ? 'truncate text-[18px] leading-[1.3] tracking-[-0.02em]'
                      : 'text-[34px] leading-[1.1] tracking-[-0.04em]'
                  }`}
                >
                  {task.title}
                </h2>
                {(task.jira.length > 0 || prs.length > 0) && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] text-quiet">
                    {task.jira.map((id) => {
                      const url = ticketLink(id, ticketPattern)
                      return url ? (
                        <a
                          key={id}
                          href={url}
                          target="_blank"
                          rel="noreferrer"
                          title={`Opens ${url}`}
                          data-testid="task-view-ticket"
                          className={chipClass}
                        >
                          <JiraIcon />
                          {ticketKey(id)}
                        </a>
                      ) : (
                        <span
                          key={id}
                          className="inline-flex h-6 items-center gap-1.5 px-1 font-mono text-[11.5px]"
                        >
                          <JiraIcon />
                          {id}
                        </span>
                      )
                    })}
                    {task.jira.some((id) => !ticketLink(id, ticketPattern)) && (
                      <button
                        type="button"
                        onClick={() => useApp.setState({ editingTicketUrl: true })}
                        data-testid="ticket-url-set"
                        className="font-sans text-[12px] underline underline-offset-2 hover:text-ink"
                      >
                        make{' '}
                        {task.jira.filter((id) => !ticketLink(id, ticketPattern)).length > 1
                          ? 'them links'
                          : 'it a link'}
                      </button>
                    )}
                    {/* The plan shows the task's PRs; a step shows only its own. */}
                    {prs.map((url) => (
                      <PrLink key={url} url={url} testId={step ? 'step-pr' : 'task-pr'} />
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="mx-auto flex max-w-[820px] flex-col gap-5 px-10 pb-16 pt-3">
              {task.problems.length > 0 && (
                <section
                  data-testid="task-problems"
                  className="rounded-lg border border-err bg-err-soft px-4 py-3 text-[13px] text-err"
                >
                  <h3 className="m-0 mb-1 text-[12.5px] font-semibold">
                    This task could not be read fully
                  </h3>
                  <ul className="m-0 list-disc pl-5">
                    {task.problems.map((problem, index) => (
                      <li key={index}>{problem}</li>
                    ))}
                  </ul>
                </section>
              )}

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-hair pt-4 text-[12.5px] text-quiet">
                {!step && task.specFile ? (
                  // The plan and the spec beside it: one shows at a time.
                  <span
                    role="group"
                    aria-label="Plan or spec"
                    className="inline-flex rounded-md border border-hair p-0.5"
                  >
                    {(
                      [
                        ['Plan', false, 'show-plan-page'],
                        ['Spec', true, 'show-spec']
                      ] as const
                    ).map(([label, showSpec, testId]) => (
                      <button
                        key={label}
                        type="button"
                        aria-pressed={Boolean(spec) === showSpec}
                        onClick={() => setSpecShown(showSpec)}
                        data-testid={testId}
                        className={`rounded-[4px] px-2.5 py-0.5 text-[12.5px] ${
                          Boolean(spec) === showSpec
                            ? 'bg-track font-semibold text-ink'
                            : 'hover:text-ink'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </span>
                ) : (
                  <span className="font-semibold text-ink">
                    {step ? `Step ${step.id} · ${TASK_STATUS_LABEL[step.status]}` : 'Plan'}
                  </span>
                )}
                {file && <span className="font-mono">{file}</span>}
                {step && (
                  <button
                    type="button"
                    onClick={() => pick(undefined)}
                    data-testid="show-plan"
                    className="ml-auto underline underline-offset-2 hover:text-ink"
                  >
                    Back to the plan
                  </button>
                )}
              </div>
              {step && step.problems.length > 0 && (
                <p className="m-0 text-[13px] text-err">{step.problems.join(' ')}</p>
              )}

              {file ? (
                <div data-testid={step ? 'task-step-file' : spec ? 'task-spec' : 'task-plan'}>
                  {shown?.error ? (
                    <p className="m-0 text-[13px] text-err">
                      The file could not be read: {shown.error}
                      <RetryButton onRetry={() => setAttempt((n) => n + 1)} />
                    </p>
                  ) : shown?.text === undefined ? (
                    <p className="m-0 text-quiet">Reading the file.</p>
                  ) : shown.text.trim() ? (
                    <Prose text={shown.text} />
                  ) : (
                    <p className="m-0 text-quiet">The file has no text.</p>
                  )}
                </div>
              ) : (
                <p className="m-0 text-quiet">This task has no plan file.</p>
              )}
            </div>
          </div>
        </div>
      </section>
    </>
  )
}
