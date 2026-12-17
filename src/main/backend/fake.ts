// A thread backend that replays scripted threads. No Claude, no subprocess,
// no file access: tests of the app use it, so they are fast and cost nothing.
//
// A message that starts with "scenario: <name>" plays that script. Any other
// message is answered with "You said: ...".
//
// The scripts copy what the real backend was seen to do in M0, including the
// awkward parts: a turn that ends while subagents still run, and a thread that
// then starts a new turn by itself.

import { randomUUID } from 'node:crypto'
import type {
  ApprovalDecision,
  HistoryItem,
  ImageAttachment,
  ModelOption,
  PermissionModeName,
  SessionHistory,
  SessionSummary,
  SlashCommandInfo,
  StartThreadOptions,
  TaskPatch,
  TaskStatus,
  ThreadEvent
} from '../../shared/types'
import { pageOf } from './history'
import type { BackendEventSink, ThreadBackend } from './types'

export const FAKE_SESSION: SessionSummary = {
  sessionId: 'fake-session-1',
  title: 'An earlier conversation',
  lastModified: Date.UTC(2026, 0, 15, 10, 0, 0)
}

/**
 * Sessions as VS Code or a terminal would leave them, most recent first. The
 * first one changed two minutes ago: it may still be open where it was made.
 * The last one does not say which folder it worked in.
 */
export function fakeOutsideSessions(now: number = Date.now()): SessionSummary[] {
  const on = (day: number): number => Date.UTC(2026, 10, day, 9, 0, 0)
  return [
    {
      sessionId: 'fake-outside-fresh',
      title: 'Still open in the editor',
      lastModified: now - 120_000,
      cwd: '/work/demo'
    },
    {
      sessionId: 'fake-outside-login',
      title: 'Fix the login page',
      lastModified: on(20),
      cwd: '/work/demo'
    },
    {
      sessionId: 'fake-outside-trip',
      title: 'Plan the trip',
      lastModified: on(19),
      cwd: '/home/me/notes'
    },
    {
      sessionId: 'fake-outside-long',
      title: 'A very long refactoring',
      lastModified: on(18),
      cwd: '/work/demo'
    },
    { sessionId: 'fake-outside-nowhere', title: 'A session with no folder', lastModified: on(1) }
  ]
}

/** How many items the session "fake-outside-long" has: two full pages and a part of one. */
export const FAKE_LONG_ITEMS = 700

function longHistory(): HistoryItem[] {
  return Array.from({ length: FAKE_LONG_ITEMS }, (_, index): HistoryItem =>
    index % 2 === 0
      ? { kind: 'user', text: `Old question ${index + 1}`, images: 0 }
      : { kind: 'assistant', text: `Old answer ${index + 1}` }
  )
}

export const FAKE_HISTORY: SessionHistory = {
  omitted: 0,
  items: [
    { kind: 'user', text: 'What is in this picture?', images: 1 },
    { kind: 'assistant', text: 'A red square.' },
    { kind: 'user', text: 'Now count to a million.', images: 0 },
    { kind: 'note', text: 'You stopped this turn.' }
  ]
}

export const FAKE_COMMANDS: SlashCommandInfo[] = [
  {
    name: 'hello-probe',
    description: 'Replies with a fixed line.',
    argumentHint: '<number>',
    aliases: [],
    builtin: false
  },
  {
    name: 'review',
    description: 'Reviews a change.',
    argumentHint: '',
    aliases: [],
    builtin: false
  },
  {
    name: 'tools:ask',
    description: 'Answers a question about the tools.',
    argumentHint: '',
    aliases: [],
    builtin: false
  },
  {
    name: 'usage',
    description: 'Shows how much was used.',
    argumentHint: '',
    aliases: ['cost'],
    builtin: true
  }
]

/** The questions of the "question" scenario. Answers come back keyed by these texts. */
export const FAKE_QUESTIONS = {
  drink: 'Which drink should I order?',
  extras: 'Which extras do you want?',
  layout: 'Which layout do you prefer?'
}

/** Modes in which a file edit is not asked about, as in Claude Code. */
const EDITS_WITHOUT_ASKING: readonly string[] = ['acceptEdits', 'bypassPermissions']

class Interrupted extends Error {}
class ScriptedFailure extends Error {}

interface FakeThread {
  id: string
  cwd: string
  sessionId: string
  mode: PermissionModeName
  model: string | undefined
  /** Turns wait for each other, like messages sent to a busy thread. */
  queue: Promise<void>
  /** The turn that is running, if any. Aborting it is what Stop does. */
  turn: AbortController | undefined
  pending: Map<string, (decision: ApprovalDecision) => void>
  tasks: Map<string, ReturnType<typeof setInterval>>
  /** What the thread says by itself once everything alongside has ended. */
  followUp: (() => string) | undefined
  stoppedTasks: number
}

/** What a script can do. Every call that takes time ends early when the turn is stopped. */
interface Script {
  thread: FakeThread
  say(text: string): Promise<void>
  tool(name: string, input: unknown): Promise<void>
  /** Shows an approval card and waits for the answer. */
  ask(toolName: string, input: unknown, title?: string): Promise<ApprovalDecision>
  pause(steps?: number): Promise<void>
  /** Changes the permission mode in the middle of a turn, as Claude Code does. */
  setMode(mode: PermissionModeName): void
  /** Starts a subagent or a background command that ends by itself after `steps`. */
  startTask(patch: TaskPatch, steps: number, summary: string): void
  subagentStep(toolUseId: string, name: string, input: unknown): void
}

type Scenario = (script: Script) => Promise<void>

const SCENARIOS: Record<string, Scenario> = {
  /** A file edit that needs approval, unless the permission mode says otherwise. */
  approval: async (s) => {
    const input = { file_path: `${s.thread.cwd}/hello.txt`, content: 'hi' }
    await s.tool('Write', input)
    const allowed =
      EDITS_WITHOUT_ASKING.includes(s.thread.mode) ||
      (await s.ask('Write', input, 'Claude wants to write hello.txt')).allow
    await s.say(allowed ? 'I wrote hello.txt.' : 'I did not write the file.')
  },

  /** Claude asks two questions: one with a single choice, one with several. */
  question: async (s) => {
    const input = {
      questions: [
        {
          question: FAKE_QUESTIONS.drink,
          header: 'Drink',
          multiSelect: false,
          options: [
            { label: 'Tea', description: 'Hot, with milk.' },
            { label: 'Coffee', description: 'Black, no sugar.' }
          ]
        },
        {
          question: FAKE_QUESTIONS.extras,
          header: 'Extras',
          multiSelect: true,
          options: [
            { label: 'Sugar', description: 'One spoon.' },
            { label: 'Biscuit', description: 'On the side.' },
            { label: 'Napkin', description: '' }
          ]
        }
      ]
    }
    await s.tool('AskUserQuestion', input)
    const decision = await s.ask('AskUserQuestion', input)
    if (!decision.allow) {
      await s.say(`No answer came. I was told: ${decision.message ?? 'nothing'}`)
      return
    }
    const drink = decision.answers?.[FAKE_QUESTIONS.drink] ?? 'no answer'
    const extras = decision.answers?.[FAKE_QUESTIONS.extras] ?? 'no answer'
    await s.say(`Drink: ${drink}. Extras: ${extras}.`)
  },

  /** A question whose options come with a preview to compare. */
  preview: async (s) => {
    const input = {
      questions: [
        {
          question: FAKE_QUESTIONS.layout,
          header: 'Layout',
          multiSelect: false,
          options: [
            {
              label: 'Side by side',
              description: 'The list on the left.',
              preview: '```\n+------+----------+\n| list | detail   |\n+------+----------+\n```'
            },
            {
              label: 'Stacked',
              description: 'The list on top.',
              preview:
                '```\n+----------+\n| list     |\n+----------+\n| detail   |\n+----------+\n```'
            },
            { label: 'You choose', description: 'No preference.' }
          ]
        }
      ]
    }
    await s.tool('AskUserQuestion', input)
    const decision = await s.ask('AskUserQuestion', input)
    const layout = decision.allow ? decision.answers?.[FAKE_QUESTIONS.layout] : undefined
    await s.say(`Layout: ${layout ?? 'no answer'}.`)
  },

  /** Claude proposes a plan, as it does at the end of plan mode. */
  plan: async (s) => {
    const input = {
      plan: '## Say hi in a file\n\n1. Create `hello.txt`.\n2. Write **hi** in it.\n',
      planFilePath: `${s.thread.cwd}/.claude/plans/say-hi.md`
    }
    await s.tool('ExitPlanMode', input)
    const decision = await s.ask('ExitPlanMode', input)
    if (!decision.allow) {
      await s.say(`The plan was not approved. I was told: ${decision.message ?? 'nothing'}`)
      return
    }
    // As in Claude Code, an approved plan ends plan mode, for the mode that was asked.
    s.setMode(decision.mode ?? 'default')
    await s.say('The plan is approved. I start now.')
  },

  /** A long answer, to try Stop and the layout of a long thread. */
  long: async (s) => {
    for (let line = 1; line <= 400; line++) {
      await s.say(`Line ${line} of a long answer.`)
    }
  },

  /** Two subagents and a command one of them starts. The turn ends before they do. */
  subagents: async (s) => {
    await s.tool('Agent', { description: 'Count the files' })
    await s.tool('Agent', { description: 'Read the notes' })
    s.startTask(
      { id: 'task-a', toolUseId: 'tool-a', kind: 'agent', title: 'Count the files' },
      12,
      'There are 4 files.'
    )
    s.startTask(
      { id: 'task-b', toolUseId: 'tool-b', kind: 'agent', title: 'Read the notes' },
      18,
      'The notes are short.'
    )
    await s.pause()
    s.subagentStep('tool-a', 'Bash', { command: 'ls' })
    s.startTask({ id: 'task-c', parentId: 'task-a', kind: 'shell', title: 'ls' }, 4, '')
    s.thread.followUp = () => 'ALL DONE'
    await s.say('Both are running. I will report when they finish.')
  },

  /** One subagent that runs until it is stopped. */
  /** A command to run in a terminal, with a placeholder for a value Claude does not have. */
  command: async (s) => {
    await s.say('Run this in the folder:\n\n```bash\necho "hello <NAME>"\n```')
  },

  /** A code block taller than the window, to copy while it scrolls. */
  code: async (s) => {
    const lines = Array.from({ length: 120 }, (_, i) => `print("line ${i + 1}")`).join('\n')
    await s.say(`Here is the script:\n\n\`\`\`python\n${lines}\n\`\`\`\n\nThat is all.`)
  },

  /** The answer of a mapping thread: what it found, and the mapping as one JSON block. */
  mapping: async (s) => {
    const mapping = {
      version: 1,
      root: '.',
      unit: 'folder',
      match: '*',
      entry: ['README.md'],
      fields: {
        title: { from: 'heading' },
        status: { from: 'line', pattern: '^Status: (.+)$' }
      },
      statuses: [{ match: '^shipped$', status: 'done' }]
    }
    await s.say(
      `Each folder is one project, with a README and a Status line.\n\n\`\`\`json\n${JSON.stringify(mapping, null, 2)}\n\`\`\``
    )
  },

  /** Claude's todo list, kept item by item as Claude Code does in an SDK session. */
  todos: async (s) => {
    for (const subject of ['Read the notes', 'Write the summary', 'Check the links']) {
      await s.tool('TaskCreate', {
        subject,
        description: subject,
        activeForm: `Doing: ${subject.toLowerCase()}`
      })
    }
    await s.tool('TaskUpdate', { taskId: '1', status: 'in_progress' })
    await s.pause()
    await s.tool('TaskUpdate', { taskId: '1', status: 'completed' })
    await s.tool('TaskUpdate', { taskId: '2', status: 'in_progress' })
    await s.say('One done, two to go.')
  },

  'slow subagent': async (s) => {
    await s.tool('Agent', { description: 'Watch the folder' })
    s.startTask(
      { id: 'task-slow', toolUseId: 'tool-slow', kind: 'agent', title: 'Watch the folder' },
      2000,
      'Nothing changed.'
    )
    s.thread.followUp = () =>
      s.thread.stoppedTasks > 0 ? 'The subagent was stopped.' : 'The subagent finished.'
    await s.say('It is watching.')
  },

  /** The backend itself fails, as when Claude Code cannot start. */
  failure: async () => {
    throw new ScriptedFailure('The fake backend failed on purpose.')
  }
}

export const FAKE_SCENARIOS = Object.keys(SCENARIOS)

export interface FakeOptions {
  /** Milliseconds between two things a script does. Zero plays as fast as possible. */
  stepMs?: number
}

/** The models the fake offers, shaped like Claude Code's list. */
const FAKE_MODELS: ModelOption[] = [
  { value: 'default', label: 'Default (recommended)', description: 'The model from the settings' },
  { value: 'fake-large', label: 'Fake Large', description: 'For hard work' },
  { value: 'fake-small', label: 'Fake Small', description: 'For quick answers' }
]

export class FakeBackend implements ThreadBackend {
  private threads = new Map<string, FakeThread>()
  private readonly stepMs: number

  constructor(
    private readonly emit: BackendEventSink,
    options: FakeOptions = {}
  ) {
    this.stepMs = options.stepMs ?? 12
  }

  async start(options: StartThreadOptions, threadId?: string): Promise<string> {
    const id = threadId ?? randomUUID()
    const thread: FakeThread = {
      id,
      cwd: options.cwd,
      sessionId: options.resume ?? `fake-session-${id.slice(0, 8)}`,
      mode: options.permissionMode ?? 'default',
      model: options.model,
      queue: Promise.resolve(),
      turn: undefined,
      pending: new Map(),
      tasks: new Map(),
      followUp: undefined,
      stoppedTasks: 0
    }
    this.threads.set(id, thread)
    // Like Claude Code, the list of commands arrives shortly after the start.
    setTimeout(() => {
      if (this.threads.has(id)) this.emit(id, { kind: 'commands', commands: FAKE_COMMANDS })
    }, this.stepMs)
    return id
  }

  send(threadId: string, text: string, images: ImageAttachment[] = []): void {
    const thread = this.mustGet(threadId)
    this.emit(threadId, { kind: 'sent' })
    const scenario = this.scenarioFor(text, images.length)
    thread.queue = thread.queue.then(() => this.runTurn(thread, scenario))
  }

  async interrupt(threadId: string): Promise<void> {
    this.mustGet(threadId).turn?.abort()
  }

  async stopTask(threadId: string, taskId: string): Promise<void> {
    const thread = this.mustGet(threadId)
    if (!thread.tasks.has(taskId)) return
    thread.stoppedTasks += 1
    this.endTask(thread, taskId, 'stopped', '')
  }

  async setPermissionMode(threadId: string, mode: PermissionModeName): Promise<void> {
    this.mustGet(threadId).mode = mode
  }

  async models(threadId: string): Promise<ModelOption[]> {
    this.mustGet(threadId)
    return FAKE_MODELS
  }

  async setModel(threadId: string, model: string | undefined): Promise<void> {
    this.mustGet(threadId).model = model
  }

  resolveApproval(threadId: string, requestId: string, decision: ApprovalDecision): void {
    this.mustGet(threadId).pending.get(requestId)?.(decision)
  }

  async listSessions(): Promise<SessionSummary[]> {
    return [FAKE_SESSION]
  }

  async listOutsideSessions(): Promise<SessionSummary[]> {
    return fakeOutsideSessions()
  }

  async sessionInfo(sessionId: string): Promise<SessionSummary | undefined> {
    return [FAKE_SESSION, ...fakeOutsideSessions()].find(
      (session) => session.sessionId === sessionId
    )
  }

  async history(_dir: string, sessionId: string, before?: number): Promise<SessionHistory> {
    if (sessionId === FAKE_SESSION.sessionId) return FAKE_HISTORY
    if (sessionId === 'fake-outside-long') return pageOf(longHistory(), before)
    if (sessionId === 'fake-session-lost') throw new Error(`No session ${sessionId}.`)
    // The fake keeps no conversation. A session it started is told apart by its id.
    return { omitted: 0, items: [{ kind: 'assistant', text: `Earlier messages of ${sessionId}.` }] }
  }

  close(threadId: string): void {
    const thread = this.threads.get(threadId)
    if (!thread) return
    // Removed first: a turn that is stopped this way reports nothing more.
    this.threads.delete(threadId)
    thread.turn?.abort()
    for (const timer of thread.tasks.values()) clearInterval(timer)
  }

  closeAll(): void {
    for (const threadId of [...this.threads.keys()]) this.close(threadId)
  }

  private mustGet(threadId: string): FakeThread {
    const thread = this.threads.get(threadId)
    if (!thread) throw new Error(`Unknown thread ${threadId}`)
    return thread
  }

  private scenarioFor(text: string, images: number): Scenario {
    // The request of a mapping thread plays the mapping scenario.
    if (text.startsWith('Please map this repository')) return SCENARIOS.mapping
    const named = /^scenario:\s*(.+)$/i.exec(text.trim())?.[1].trim().toLowerCase()
    if (named === undefined) {
      const seen = images === 0 ? '' : ` I see ${images} ${images === 1 ? 'image' : 'images'}.`
      return (s) => s.say(`You said: ${text}${seen}`)
    }
    return (
      SCENARIOS[named] ??
      ((s) => s.say(`No scenario is named "${named}". Known: ${FAKE_SCENARIOS.join(', ')}.`))
    )
  }

  private async runTurn(thread: FakeThread, scenario: Scenario): Promise<void> {
    if (!this.threads.has(thread.id)) return
    const turn = new AbortController()
    thread.turn = turn
    const started = Date.now()
    // Claude Code announces the session at the start of every turn.
    this.emit(thread.id, {
      kind: 'init',
      sessionId: thread.sessionId,
      model: thread.model ?? 'fake-model',
      cwd: thread.cwd,
      permissionMode: thread.mode,
      claudeCodeVersion: 'fake',
      tools: 3,
      skills: FAKE_COMMANDS.filter((c) => !c.builtin).map((c) => c.name),
      slashCommands: FAKE_COMMANDS.map((c) => c.name),
      mcpServers: []
    })

    let stopped = false
    try {
      await scenario(this.script(thread, turn.signal))
    } catch (error) {
      if (error instanceof ScriptedFailure) {
        thread.turn = undefined
        this.emit(thread.id, { kind: 'error', message: error.message })
        return
      }
      if (!(error instanceof Interrupted)) throw error
      stopped = true
    }
    thread.turn = undefined
    if (!this.threads.has(thread.id)) return
    this.emit(thread.id, {
      kind: 'result',
      subtype: stopped ? 'error_during_execution' : 'success',
      isError: stopped,
      durationMs: Date.now() - started,
      text: ''
    })
    this.settle(thread)
  }

  private script(thread: FakeThread, signal: AbortSignal): Script {
    const pause = (steps = 1): Promise<void> =>
      new Promise((resolve, reject) => {
        if (signal.aborted) return reject(new Interrupted())
        const onAbort = (): void => {
          clearTimeout(timer)
          reject(new Interrupted())
        }
        const timer = setTimeout(() => {
          signal.removeEventListener('abort', onAbort)
          resolve()
        }, this.stepMs * steps)
        signal.addEventListener('abort', onAbort, { once: true })
      })
    const assistant = (blocks: Extract<ThreadEvent, { kind: 'assistant' }>['blocks']): void =>
      this.emit(thread.id, {
        kind: 'assistant',
        blocks,
        fromSubagent: false,
        parentToolUseId: null
      })

    return {
      thread,
      pause,
      setMode: (mode) => {
        thread.mode = mode
        this.emit(thread.id, { kind: 'mode', mode })
      },
      say: async (reply) => {
        // Streamed in pieces first, then given whole, as the SDK does.
        for (const piece of reply.match(/\S+\s*/g) ?? []) {
          await pause()
          this.emit(thread.id, { kind: 'delta', text: piece })
        }
        assistant([{ type: 'text', text: reply }])
      },
      tool: async (name, input) => {
        await pause()
        assistant([{ type: 'tool_use', name, input }])
      },
      ask: (toolName, input, title) =>
        new Promise<ApprovalDecision>((resolve, reject) => {
          const requestId = randomUUID()
          const settle = (): void => {
            thread.pending.delete(requestId)
            signal.removeEventListener('abort', onAbort)
            this.emit(thread.id, { kind: 'approval_resolved', requestId })
          }
          const onAbort = (): void => {
            settle()
            reject(new Interrupted())
          }
          thread.pending.set(requestId, (decision) => {
            settle()
            resolve(decision)
          })
          signal.addEventListener('abort', onAbort, { once: true })
          this.emit(thread.id, { kind: 'approval', requestId, toolName, input, title })
        }),
      startTask: (patch, steps, summary) => {
        let done = 0
        this.emit(thread.id, { kind: 'task', patch: { ...patch, status: 'running' } })
        const timer = setInterval(() => {
          done += 1
          if (done >= steps) return this.endTask(thread, patch.id, 'completed', summary)
          this.emit(thread.id, {
            kind: 'task',
            patch: {
              id: patch.id,
              activity: `Step ${done} of ${steps}`,
              toolUses: done,
              tokens: done * 150
            }
          })
        }, this.stepMs * 4)
        thread.tasks.set(patch.id, timer)
      },
      subagentStep: (toolUseId, name, input) =>
        this.emit(thread.id, {
          kind: 'assistant',
          blocks: [{ type: 'tool_use', name, input }],
          fromSubagent: true,
          parentToolUseId: toolUseId
        })
    }
  }

  private endTask(thread: FakeThread, taskId: string, status: TaskStatus, summary: string): void {
    clearInterval(thread.tasks.get(taskId))
    thread.tasks.delete(taskId)
    if (!this.threads.has(thread.id)) return
    this.emit(thread.id, { kind: 'task', patch: { id: taskId, status, summary } })
    this.settle(thread)
  }

  /** Once its turn is over and nothing runs alongside, a thread speaks again or goes idle. */
  private settle(thread: FakeThread): void {
    if (thread.turn || thread.tasks.size > 0) return
    const followUp = thread.followUp
    thread.followUp = undefined
    if (!followUp) return
    thread.queue = thread.queue.then(() => this.runTurn(thread, (s) => s.say(followUp())))
  }
}
