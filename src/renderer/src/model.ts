// What the window knows about each thread, and how SDK events change it.
// Pure functions only: no React, no IPC. This is the part worth unit-testing.

import type {
  PermissionModeName,
  SessionHistory,
  SlashCommandInfo,
  TaskKind,
  TaskStatus,
  ThreadEvent,
  ThreadState,
  ThreadSummary
} from '../../shared/types'

export interface SessionFacts {
  sessionId: string
  model: string
  claudeCodeVersion: string
  tools: number
  skills: number
  slashCommands: number
  mcpServers: { name: string; status: string }[]
}

/** One tool call made by a subagent. */
export interface StepView {
  name: string
  summary: string
}

/** A subagent or a background command of a thread. */
export interface TaskView {
  id: string
  toolUseId?: string
  parentId?: string
  kind: TaskKind
  title: string
  agentType?: string
  status: TaskStatus
  activity?: string
  lastTool?: string
  toolUses: number
  tokens?: number
  durationMs?: number
  summary?: string
  startedAt: number
  endedAt?: number
  steps: StepView[]
}

export type Item =
  | {
      kind: 'user'
      text: string
      /** Data URLs of images pasted in this session. */
      images: string[]
      /** Images of a past message, known only by their count. */
      pastImages: number
    }
  | { kind: 'assistant'; text: string }
  | { kind: 'tool'; name: string; input: unknown; fromSubagent: boolean }
  | { kind: 'session'; facts: SessionFacts }
  | { kind: 'note'; text: string; tone: 'quiet' | 'error' }

export interface Approval {
  requestId: string
  toolName: string
  input: unknown
  title?: string
}

export interface ThreadView {
  id: string
  cwd: string
  title: string
  state: ThreadState
  /**
   * False for a thread kept from an earlier run whose messages are not in the
   * window yet. It is listed, and opened when it is selected.
   */
  loaded: boolean
  mode?: string
  items: Item[]
  streaming: string
  approvals: Approval[]
  tasks: TaskView[]
  /** The list behind the "/" menu. Undefined until Claude Code has sent it. */
  commands?: SlashCommandInfo[]
  /** True between a click on Stop and the end of that turn. */
  stopRequested: boolean
  rawTypes: Record<string, number>
}

export type Action =
  | { type: 'created'; id: string; cwd: string; title: string }
  /** The threads the app remembers, as listed when the window starts. */
  | { type: 'listed'; threads: ThreadSummary[] }
  /** A thread kept from an earlier run was opened and never had a turn. */
  | { type: 'opened'; id: string }
  | { type: 'removed'; id: string }
  | { type: 'userMessage'; id: string; text: string; images: string[] }
  | { type: 'mode'; id: string; mode: string }
  | { type: 'stopRequested'; id: string }
  | {
      type: 'history'
      id: string
      history: SessionHistory
      /** The app was closed while this thread was working. */
      wasInterrupted?: boolean
    }
  | { type: 'note'; id: string; text: string; tone: 'quiet' | 'error' }
  | { type: 'event'; id: string; event: ThreadEvent; at: number }

export const STATE_LABEL: Record<ThreadState, string> = {
  idle: 'Idle',
  running: 'Working',
  waiting: 'Needs you',
  background: 'Background work',
  interrupted: 'Interrupted',
  error: 'Stopped on an error'
}

export const MODES: { value: PermissionModeName; label: string }[] = [
  { value: 'default', label: 'Ask before acting' },
  { value: 'acceptEdits', label: 'Edit files without asking' },
  { value: 'plan', label: 'Plan only' },
  { value: 'auto', label: 'Auto' }
]

export function folderName(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? path
}

/** One line that says what a tool call is about: a path, a command, a search. */
export function toolSummary(input: unknown, cwd: string): string {
  if (!input || typeof input !== 'object') return ''
  const record = input as Record<string, unknown>
  const keys = ['file_path', 'path', 'command', 'pattern', 'query', 'url', 'description', 'skill']
  for (const key of keys) {
    const value = record[key]
    if (typeof value !== 'string' || !value) continue
    // A path inside the thread's folder reads better without the folder in front.
    const short = value.startsWith(`${cwd}/`) ? value.slice(cwd.length + 1) : value
    return short.replace(/\s+/g, ' ').slice(0, 160)
  }
  return ''
}

/**
 * What is typed after the slash, in lower case, while a message is still only
 * "/word". Undefined otherwise: a command is always the first word of a
 * message, and a path such as /Users/me is not one.
 */
export function slashQuery(draft: string): string | undefined {
  const match = /^\/([^\s/]*)$/.exec(draft)
  return match ? match[1].toLowerCase() : undefined
}

/** The id of one row of the "/" menu, so the message box can name the highlighted one. */
export function slashOptionId(menuId: string, index: number): string {
  return `${menuId}-${index}`
}

/**
 * The commands that fit what is typed, best first: the exact name, then names
 * that start with it, then names with a part that starts with it
 * (plugin:skill, some-skill), then names that contain it, then descriptions.
 * Within a group the order of the list is kept.
 */
export function matchCommands(commands: SlashCommandInfo[], query: string): SlashCommandInfo[] {
  if (!query) return commands
  const rank = (command: SlashCommandInfo): number => {
    const name = command.name.toLowerCase()
    const aliases = command.aliases.map((alias) => alias.toLowerCase())
    if (name === query || aliases.includes(query)) return 0
    if (name.startsWith(query)) return 1
    if (aliases.some((alias) => alias.startsWith(query))) return 2
    if (name.split(/[:\-_]/).some((part) => part.startsWith(query))) return 2
    if (name.includes(query)) return 3
    // One or two letters are found in nearly every description.
    if (query.length >= 3 && command.description.toLowerCase().includes(query)) return 4
    return -1
  }
  return commands
    .map((command, index) => ({ command, index, rank: rank(command) }))
    .filter((entry) => entry.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.command)
}

export function runningTasks(thread: ThreadView): TaskView[] {
  return thread.tasks.filter((task) => task.status === 'running')
}

function applyTask(
  thread: ThreadView,
  event: Extract<ThreadEvent, { kind: 'task' }>,
  at: number
): ThreadView {
  const { patch } = event
  const existing = thread.tasks.find((task) => task.id === patch.id)
  const base: TaskView = existing ?? {
    id: patch.id,
    kind: 'other',
    title: 'Background task',
    status: 'running',
    toolUses: 0,
    startedAt: at,
    steps: []
  }
  // Only fields the patch really carries replace what is known.
  const defined = Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined)
  )
  const next: TaskView = { ...base, ...defined }
  if (next.status !== 'running' && next.endedAt === undefined) next.endedAt = at
  const tasks = existing
    ? thread.tasks.map((task) => (task.id === patch.id ? next : task))
    : [...thread.tasks, next]
  return { ...thread, tasks }
}

function applyAssistant(
  thread: ThreadView,
  event: Extract<ThreadEvent, { kind: 'assistant' }>
): ThreadView {
  // What a subagent does belongs to its own card, not to the main conversation.
  const owner = event.parentToolUseId
    ? thread.tasks.find((task) => task.toolUseId === event.parentToolUseId)
    : undefined
  if (owner) {
    const steps = event.blocks
      .filter((block) => block.type === 'tool_use')
      .map((block) => ({ name: block.name, summary: toolSummary(block.input, thread.cwd) }))
    if (steps.length === 0) return thread
    return {
      ...thread,
      tasks: thread.tasks.map((task) =>
        task.id === owner.id ? { ...task, steps: [...task.steps, ...steps] } : task
      )
    }
  }

  const items = [...thread.items]
  for (const block of event.blocks) {
    if (block.type === 'text') {
      if (!event.fromSubagent) items.push({ kind: 'assistant', text: block.text })
    } else {
      items.push({
        kind: 'tool',
        name: block.name,
        input: block.input,
        fromSubagent: event.fromSubagent
      })
    }
  }
  return { ...thread, items, streaming: event.fromSubagent ? thread.streaming : '' }
}

function applyEvent(thread: ThreadView, event: ThreadEvent, at: number): ThreadView {
  switch (event.kind) {
    case 'state':
      return { ...thread, state: event.state }
    case 'init': {
      // Claude Code announces the session at the start of every turn. Show it once.
      const known = thread.items.some(
        (item) => item.kind === 'session' && item.facts.sessionId === event.sessionId
      )
      if (known) return { ...thread, mode: event.permissionMode }
      return {
        ...thread,
        mode: event.permissionMode,
        items: [
          ...thread.items,
          {
            kind: 'session',
            facts: {
              sessionId: event.sessionId,
              model: event.model,
              claudeCodeVersion: event.claudeCodeVersion,
              tools: event.tools,
              skills: event.skills.length,
              slashCommands: event.slashCommands.length,
              mcpServers: event.mcpServers
            }
          }
        ]
      }
    }
    case 'delta':
      return { ...thread, streaming: thread.streaming + event.text }
    case 'assistant':
      return applyAssistant(thread, event)
    case 'task':
      return applyTask(thread, event, at)
    case 'commands':
      return { ...thread, commands: event.commands }
    case 'approval':
      return { ...thread, approvals: [...thread.approvals, event] }
    case 'approval_resolved':
      return {
        ...thread,
        approvals: thread.approvals.filter((a) => a.requestId !== event.requestId)
      }
    case 'result': {
      const seconds = (event.durationMs / 1000).toFixed(1)
      let note: Item
      if (!event.isError) note = { kind: 'note', tone: 'quiet', text: `Done in ${seconds} s` }
      else if (thread.stopRequested)
        note = { kind: 'note', tone: 'quiet', text: 'You stopped this turn.' }
      else note = { kind: 'note', tone: 'error', text: `The turn ended early (${event.subtype}).` }
      return { ...thread, streaming: '', stopRequested: false, items: [...thread.items, note] }
    }
    case 'error':
      return {
        ...thread,
        streaming: '',
        stopRequested: false,
        items: [...thread.items, { kind: 'note', tone: 'error', text: event.message }]
      }
    case 'raw': {
      const key = event.subtype ? `${event.type}/${event.subtype}` : event.type
      return { ...thread, rawTypes: { ...thread.rawTypes, [key]: (thread.rawTypes[key] ?? 0) + 1 } }
    }
  }
}

function emptyThread(
  id: string,
  cwd: string,
  title: string,
  state: ThreadState,
  loaded: boolean
): ThreadView {
  return {
    id,
    cwd,
    title,
    state,
    loaded,
    items: [],
    streaming: '',
    approvals: [],
    tasks: [],
    stopRequested: false,
    rawTypes: {}
  }
}

function update(
  threads: ThreadView[],
  id: string,
  change: (thread: ThreadView) => ThreadView
): ThreadView[] {
  return threads.map((thread) => (thread.id === id ? change(thread) : thread))
}

export function reducer(threads: ThreadView[], action: Action): ThreadView[] {
  switch (action.type) {
    case 'created':
      return [...threads, emptyThread(action.id, action.cwd, action.title, 'idle', true)]
    case 'listed': {
      // A thread already in the window keeps what it shows.
      const known = new Set(threads.map((thread) => thread.id))
      const added = action.threads
        .filter((summary) => !known.has(summary.id))
        .map((summary) => emptyThread(summary.id, summary.cwd, summary.title, summary.state, false))
      return [...threads, ...added]
    }
    case 'opened':
      return update(threads, action.id, (t) => ({ ...t, loaded: true }))
    case 'removed':
      return threads.filter((thread) => thread.id !== action.id)
    case 'userMessage':
      return update(threads, action.id, (t) => ({
        ...t,
        stopRequested: false,
        items: [
          ...t.items,
          { kind: 'user', text: action.text, images: action.images, pastImages: 0 }
        ]
      }))
    case 'stopRequested':
      return update(threads, action.id, (t) => ({ ...t, stopRequested: true }))
    case 'history': {
      // Past messages go first: anything already in the thread happened after them.
      const { items, omitted } = action.history
      const before: Item[] =
        omitted > 0
          ? [{ kind: 'note', tone: 'quiet', text: `${omitted} earlier items are not shown.` }]
          : []
      const past: Item[] = items.map((item): Item => {
        if (item.kind === 'note') return { kind: 'note', tone: 'quiet', text: item.text }
        if (item.kind === 'user')
          return { kind: 'user', text: item.text, images: [], pastImages: item.images }
        return item
      })
      const after: Item[] = [{ kind: 'note', tone: 'quiet', text: 'Resumed here.' }]
      if (action.wasInterrupted) {
        after.unshift({
          kind: 'note',
          tone: 'quiet',
          text: 'AmorIDE was closed while this thread was working. Its last turn may be unfinished.'
        })
      }
      return update(threads, action.id, (t) => ({
        ...t,
        loaded: true,
        items: [...before, ...past, ...after, ...t.items]
      }))
    }
    case 'note':
      return update(threads, action.id, (t) => ({
        ...t,
        items: [...t.items, { kind: 'note', tone: action.tone, text: action.text }]
      }))
    case 'mode':
      return update(threads, action.id, (t) => ({ ...t, mode: action.mode }))
    case 'event':
      return update(threads, action.id, (t) => applyEvent(t, action.event, action.at))
  }
}
