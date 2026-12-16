// What the window knows about each thread, and how SDK events change it.
// Pure functions only: no React, no IPC. This is the part worth unit-testing.

import type {
  HistoryItem,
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
      /** What the app added before this message to tell Claude about the thread's task. */
      note?: string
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
  /** The workspace the thread belongs to. */
  workspaceId: string
  cwd: string
  title: string
  state: ThreadState
  /** The task this thread is about, by the task's id. */
  taskId: string | null
  /** The step (subtask) of that task, by the step's id. Null for the whole task. */
  stepId: string | null
  /** The task I was last asked about telling Claude, whatever I answered. */
  taskNoteFor: string | null
  /** When something last happened in the thread, in milliseconds since 1970. */
  lastActivity: number
  /**
   * False for a thread kept from an earlier run whose messages are not in the
   * window yet. It is listed, and opened when it is selected.
   */
  loaded: boolean
  /** How many older messages of its session are not in the window. They can be asked for. */
  earlier: number
  /**
   * Set while the thread is held back from opening: when its session changed
   * outside the app, in milliseconds since 1970.
   */
  changedOutside?: number
  /** A turn ended while the thread was not open: there is an answer I have not read. */
  unread?: boolean
  mode?: string
  /** The model I chose for the thread. Null or missing: the one from my settings. */
  model?: string | null
  /** The model Claude Code said it runs on, at the last turn. */
  runningModel?: string
  /** The mode the thread was in before it went into plan mode, when that was seen. */
  modeBeforePlan?: string
  items: Item[]
  streaming: string
  approvals: Approval[]
  tasks: TaskView[]
  /** Claude's own todo list for the work, as it last wrote it (TodoWrite). Empty when it wrote none. */
  todos: TodoItem[]
  /** The list behind the "/" menu. Undefined until Claude Code has sent it. */
  commands?: SlashCommandInfo[]
  /** True between a click on Stop and the end of that turn. */
  stopRequested: boolean
  rawTypes: Record<string, number>
}

export type Action =
  | {
      type: 'created'
      id: string
      workspaceId: string
      cwd: string
      title: string
      taskId?: string | null
      stepId?: string | null
      /** When it was created. */
      at?: number
    }
  | { type: 'renamed'; id: string; title: string }
  /** The threads the app remembers, as listed when the window starts. */
  | { type: 'listed'; threads: ThreadSummary[] }
  /** A thread kept from an earlier run was opened and never had a turn. */
  | { type: 'opened'; id: string }
  | { type: 'seen'; id: string }
  | { type: 'removed'; id: string }
  /** Linked to another task, or to none. The step of the task before is dropped. */
  | { type: 'linked'; id: string; taskId: string | null }
  | { type: 'stepLinked'; id: string; stepId: string | null }
  /** I answered, yes or no, whether Claude is told about this task. */
  | { type: 'taskNoteAnswered'; id: string; taskId: string }
  /** `note` is what the app added before the text to tell Claude about the task. */
  | { type: 'userMessage'; id: string; text: string; images: string[]; note?: string }
  | { type: 'mode'; id: string; mode: string }
  | { type: 'model'; id: string; model: string | null }
  | { type: 'stopRequested'; id: string }
  | {
      type: 'history'
      id: string
      history: SessionHistory
      /** The app was closed while this thread was working. */
      wasInterrupted?: boolean
    }
  /** The page of past messages that comes before the ones already shown. */
  | { type: 'earlier'; id: string; history: SessionHistory }
  /** The thread was not opened, because its session changed outside the app at that time. */
  | { type: 'changedOutside'; id: string; at: number }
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

/** One question from Claude, with the choices it offers. */
export interface QuestionView {
  question: string
  header: string
  multiSelect: boolean
  options: {
    label: string
    description: string
    /** Something to look at before choosing: a mock-up or a code sample, as Markdown. */
    preview?: string
  }[]
}

/**
 * The questions of an AskUserQuestion request, or undefined when the request
 * does not have the shape this app knows. The input comes from Claude Code and
 * is not trusted to have it.
 */
export function readQuestions(input: unknown): QuestionView[] | undefined {
  const list = (input as { questions?: unknown } | null)?.questions
  if (!Array.isArray(list) || list.length === 0) return undefined
  const questions: QuestionView[] = []
  for (const entry of list as Record<string, unknown>[]) {
    if (typeof entry?.question !== 'string' || !Array.isArray(entry.options)) return undefined
    const options: QuestionView['options'] = []
    for (const option of entry.options as Record<string, unknown>[]) {
      if (typeof option?.label !== 'string') return undefined
      options.push({
        label: option.label,
        description: typeof option.description === 'string' ? option.description : '',
        preview:
          typeof option.preview === 'string' && option.preview.trim() ? option.preview : undefined
      })
    }
    questions.push({
      question: entry.question,
      header: typeof entry.header === 'string' ? entry.header : '',
      multiSelect: entry.multiSelect === true,
      options
    })
  }
  return questions
}

/** What I have chosen so far for one question. */
export interface Choice {
  /** Labels of the offered options I picked. */
  picked: string[]
  /** My own answer, typed. It counts only while `otherOn` is true. */
  other: string
  otherOn: boolean
}

export const NO_CHOICE: Choice = { picked: [], other: '', otherOn: false }

/** The choice after a click on one offered option. */
export function pick(question: QuestionView, choice: Choice, label: string): Choice {
  if (!question.multiSelect) return { ...choice, picked: [label], otherOn: false }
  const picked = choice.picked.includes(label)
    ? choice.picked.filter((entry) => entry !== label)
    : // Kept in the order the options are offered, whatever the order of the clicks.
      question.options.map((o) => o.label).filter((l) => l === label || choice.picked.includes(l))
  return { ...choice, picked }
}

/** The answer to send for one question, or undefined while there is none. */
export function answerOf(question: QuestionView, choice: Choice): string | undefined {
  const own = choice.otherOn ? choice.other.trim() : ''
  const parts = question.multiSelect ? [...choice.picked] : choice.picked.slice(0, 1)
  if (own) parts.push(own)
  // Claude Code expects several choices as one text, joined with ", ".
  return parts.length > 0 ? parts.join(', ') : undefined
}

/** The answers to send, by question text. Undefined until every question has one. */
export function answersOf(
  questions: QuestionView[],
  choices: Choice[]
): Record<string, string> | undefined {
  const answers: Record<string, string> = {}
  for (const [index, question] of questions.entries()) {
    const answer = answerOf(question, choices[index] ?? NO_CHOICE)
    if (answer === undefined) return undefined
    answers[question.question] = answer
  }
  return answers
}

/** A plan proposed at the end of plan mode. */
export interface PlanView {
  plan: string
  planFilePath?: string
}

/** The plan of an ExitPlanMode request, or undefined when it carries none. */
export function readPlan(input: unknown): PlanView | undefined {
  const record = input as { plan?: unknown; planFilePath?: unknown } | null
  if (typeof record?.plan !== 'string' || !record.plan.trim()) return undefined
  return {
    plan: record.plan,
    planFilePath: typeof record.planFilePath === 'string' ? record.planFilePath : undefined
  }
}

/**
 * The mode offered first when a plan is approved: the one the thread was in
 * before plan mode, or "ask before acting" when that is not known.
 */
export function modeAfterPlan(thread: ThreadView): PermissionModeName {
  const before = MODES.find((mode) => mode.value === thread.modeBeforePlan)?.value
  return before && before !== 'plan' ? before : 'default'
}

function withMode(thread: ThreadView, mode: string): ThreadView {
  if (mode === thread.mode) return thread
  const entersPlan = mode === 'plan' && thread.mode !== undefined
  return { ...thread, mode, modeBeforePlan: entersPlan ? thread.mode : thread.modeBeforePlan }
}

/** How long ago something happened, in a few characters: "now", "5 min", "2 h", "3 d". */
export function ago(then: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - then) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h`
  return `${Math.floor(hours / 24)} d`
}

/** How many threads of a workspace wait for me. Shown on a workspace that is not in front. */
export function waitingIn(threads: ThreadView[], workspaceId: string): number {
  return threads.filter(
    (thread) => thread.workspaceId === workspaceId && thread.state === 'waiting'
  ).length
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

/** One item of Claude's todo list. */
export interface TodoItem {
  /** Its number in the list, as Claude Code counts them (1, 2, 3...). */
  id: string
  content: string
  /** How Claude says it is doing it ("Running the tests"), shown while in progress. */
  activeForm?: string
  status: 'pending' | 'in_progress' | 'completed'
}

/** What a todo item says on screen. */
export function todoText(todo: TodoItem): string {
  return todo.status === 'in_progress' && todo.activeForm ? todo.activeForm : todo.content
}

const TODO_STATUSES = ['pending', 'in_progress', 'completed'] as const
const isTodoStatus = (value: unknown): value is TodoItem['status'] =>
  (TODO_STATUSES as readonly unknown[]).includes(value)

/** Claude Code keeps its todo list with one of two sets of tools. */
export const TODO_TOOLS = ['TodoWrite', 'TaskCreate', 'TaskUpdate']

/**
 * The todo list after one of Claude's todo tools: TodoWrite gives the whole
 * list; TaskCreate adds an item, numbered after the last one; TaskUpdate
 * changes or deletes one by its number. Nothing when the call is not one of
 * those, or cannot be read.
 */
export function todosAfter(
  todos: TodoItem[],
  name: string,
  input: unknown
): TodoItem[] | undefined {
  const fields = (input ?? {}) as Record<string, unknown>
  const text = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() ? value : undefined
  if (name === 'TodoWrite') {
    if (!Array.isArray(fields.todos)) return undefined
    const list: TodoItem[] = []
    for (const entry of fields.todos) {
      const { content, activeForm, status } = (entry ?? {}) as Record<string, unknown>
      if (!isTodoStatus(status) || !text(content)) continue
      list.push({
        id: String(list.length + 1),
        content: text(content)!,
        activeForm: text(activeForm),
        status
      })
    }
    return list
  }
  if (name === 'TaskCreate') {
    const subject = text(fields.subject)
    if (!subject) return undefined
    const last = Math.max(0, ...todos.map((todo) => Number(todo.id) || 0))
    return [
      ...todos,
      {
        id: String(last + 1),
        content: subject,
        activeForm: text(fields.activeForm),
        status: 'pending'
      }
    ]
  }
  if (name === 'TaskUpdate') {
    const id = text(String(fields.taskId ?? ''))
    if (!id || !todos.some((todo) => todo.id === id)) return undefined
    if (fields.status === 'deleted') return todos.filter((todo) => todo.id !== id)
    return todos.map((todo) =>
      todo.id === id
        ? {
            ...todo,
            content: text(fields.subject) ?? todo.content,
            activeForm: text(fields.activeForm) ?? todo.activeForm,
            status: isTodoStatus(fields.status) ? fields.status : todo.status
          }
        : todo
    )
  }
  return undefined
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
  let todos = thread.todos
  for (const block of event.blocks) {
    if (block.type === 'text') {
      if (!event.fromSubagent) items.push({ kind: 'assistant', text: block.text })
    } else if (TODO_TOOLS.includes(block.name) && !event.fromSubagent) {
      // Shown as a checklist beside the conversation, not as a tool call in it.
      todos = todosAfter(todos, block.name, block.input) ?? todos
    } else {
      items.push({
        kind: 'tool',
        name: block.name,
        input: block.input,
        fromSubagent: event.fromSubagent
      })
    }
  }
  return { ...thread, items, todos, streaming: event.fromSubagent ? thread.streaming : '' }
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
      const running = { ...withMode(thread, event.permissionMode), runningModel: event.model }
      if (known) return running
      return {
        ...running,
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
    case 'mode':
      return withMode(thread, event.mode)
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
      return {
        ...thread,
        streaming: '',
        stopRequested: false,
        // A turn I stopped myself is no news.
        unread: thread.stopRequested ? thread.unread : true,
        items: [...thread.items, note]
      }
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

const NOTE_OPEN = '<task-note>'
const NOTE_CLOSE = '</task-note>'

/**
 * A message as it goes to Claude when the app tells it about the thread's
 * task: the note between two marks, then what I wrote. The marks let the
 * window find the note again in a past message.
 */
export function withTaskNote(note: string, text: string): string {
  const marked = `${NOTE_OPEN}\n${note}\n${NOTE_CLOSE}`
  return text ? `${marked}\n\n${text}` : marked
}

/**
 * What follows a note that is sent as a message of its own, before a command.
 * Without it Claude takes the note as a request and starts reading the task's
 * files (seen on real Claude Code on 2026-12-11).
 */
export const NOTE_ALONE_TEXT = 'Nothing to do yet. My next message follows.'

/** The opposite of withTaskNote. A message without a note comes back as it is. */
export function splitTaskNote(message: string): { note?: string; text: string } {
  if (!message.startsWith(`${NOTE_OPEN}\n`)) return { text: message }
  const end = message.indexOf(`\n${NOTE_CLOSE}`)
  if (end < 0) return { text: message }
  const rest = message.slice(end + 1 + NOTE_CLOSE.length)
  // Something right after the closing mark means it was not written by the app.
  if (rest !== '' && !rest.startsWith('\n')) return { text: message }
  return { note: message.slice(NOTE_OPEN.length + 1, end), text: rest.replace(/^\n+/, '') }
}

/** Past messages of a session, as the window shows them. */
function pastItems(items: HistoryItem[]): Item[] {
  return items.map((item): Item => {
    if (item.kind === 'note') return { kind: 'note', tone: 'quiet', text: item.text }
    if (item.kind === 'user') {
      // A past message that began with a task note shows it apart, as it did when sent.
      const { note, text } = splitTaskNote(item.text)
      return {
        kind: 'user',
        text,
        images: [],
        pastImages: item.images,
        ...(note ? { note } : {})
      }
    }
    return item
  })
}

function emptyThread(
  known: Pick<
    ThreadView,
    | 'id'
    | 'workspaceId'
    | 'cwd'
    | 'title'
    | 'state'
    | 'taskId'
    | 'stepId'
    | 'taskNoteFor'
    | 'loaded'
    | 'lastActivity'
  >
): ThreadView {
  return {
    ...known,
    earlier: 0,
    items: [],
    streaming: '',
    approvals: [],
    tasks: [],
    todos: [],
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
      return [
        ...threads,
        emptyThread({
          id: action.id,
          workspaceId: action.workspaceId,
          cwd: action.cwd,
          title: action.title,
          state: 'idle',
          taskId: action.taskId ?? null,
          stepId: action.taskId ? (action.stepId ?? null) : null,
          taskNoteFor: null,
          loaded: true,
          lastActivity: action.at ?? 0
        })
      ]
    case 'renamed':
      return update(threads, action.id, (t) => ({ ...t, title: action.title }))
    case 'listed': {
      // A thread already in the window keeps what it shows.
      const known = new Set(threads.map((thread) => thread.id))
      const added = action.threads
        .filter((summary) => !known.has(summary.id))
        .map((summary) => {
          const thread = emptyThread({
            id: summary.id,
            workspaceId: summary.workspaceId,
            cwd: summary.cwd,
            title: summary.title,
            state: summary.state,
            taskId: summary.taskId,
            stepId: summary.stepId,
            taskNoteFor: summary.taskNoteFor,
            loaded: false,
            lastActivity: summary.lastActivity
          })
          const shown = { ...thread, unread: summary.unread, model: summary.model }
          // The mode it was last in shows before its first turn reports one.
          return summary.permissionMode ? withMode(shown, summary.permissionMode) : shown
        })
      return [...threads, ...added]
    }
    case 'opened':
      return update(threads, action.id, (t) => ({ ...t, loaded: true, changedOutside: undefined }))
    case 'seen':
      return threads.some((t) => t.id === action.id && t.unread)
        ? update(threads, action.id, (t) => ({ ...t, unread: false }))
        : threads
    case 'removed':
      return threads.filter((thread) => thread.id !== action.id)
    case 'linked':
      return update(threads, action.id, (t) =>
        t.taskId === action.taskId ? t : { ...t, taskId: action.taskId, stepId: null }
      )
    case 'stepLinked':
      return update(threads, action.id, (t) => ({ ...t, stepId: action.stepId }))
    case 'taskNoteAnswered':
      return update(threads, action.id, (t) => ({ ...t, taskNoteFor: action.taskId }))
    case 'userMessage':
      return update(threads, action.id, (t) => ({
        ...t,
        stopRequested: false,
        items: [
          ...t.items,
          {
            kind: 'user',
            text: action.text,
            images: action.images,
            pastImages: 0,
            ...(action.note ? { note: action.note } : {})
          }
        ]
      }))
    case 'stopRequested':
      return update(threads, action.id, (t) => ({ ...t, stopRequested: true }))
    case 'history': {
      // Past messages go first: anything already in the thread happened after them.
      const { items, omitted } = action.history
      const after: Item[] = [{ kind: 'note', tone: 'quiet', text: 'Resumed here.' }]
      if (action.wasInterrupted) {
        after.unshift({
          kind: 'note',
          tone: 'quiet',
          text: 'AmorIDE was closed while this thread was working. Its last turn may be unfinished.'
        })
      }
      // The todo list as the past messages left it.
      const todoCalls = items.filter(
        (item) => item.kind === 'tool' && TODO_TOOLS.includes(item.name) && !item.fromSubagent
      )
      const pastTodos = todoCalls.reduce<TodoItem[]>((list, item) => {
        const call = item as Extract<HistoryItem, { kind: 'tool' }>
        return todosAfter(list, call.name, call.input) ?? list
      }, [])
      return update(threads, action.id, (t) => ({
        ...t,
        loaded: true,
        changedOutside: undefined,
        earlier: omitted,
        todos: t.todos.length ? t.todos : pastTodos,
        items: [
          ...pastItems(items.filter((item) => !todoCalls.includes(item))),
          ...after,
          ...t.items
        ]
      }))
    }
    case 'earlier':
      return update(threads, action.id, (t) => ({
        ...t,
        earlier: action.history.omitted,
        items: [...pastItems(action.history.items), ...t.items]
      }))
    case 'changedOutside':
      return update(threads, action.id, (t) => ({ ...t, changedOutside: action.at }))
    case 'note':
      return update(threads, action.id, (t) => ({
        ...t,
        items: [...t.items, { kind: 'note', tone: action.tone, text: action.text }]
      }))
    case 'mode':
      return update(threads, action.id, (t) => withMode(t, action.mode))
    case 'model':
      return update(threads, action.id, (t) => ({ ...t, model: action.model }))
    case 'event':
      return update(threads, action.id, (t) => {
        const next = applyEvent(t, action.event, action.at)
        // The list of commands and what is not shown are not the thread doing something.
        const quiet = action.event.kind === 'raw' || action.event.kind === 'commands'
        return quiet ? next : { ...next, lastActivity: Math.max(next.lastActivity, action.at) }
      })
  }
}
