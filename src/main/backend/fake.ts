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
  ImageAttachment,
  PermissionModeName,
  SessionHistory,
  SessionSummary,
  SlashCommandInfo,
  StartThreadOptions,
  TaskPatch,
  TaskStatus,
  ThreadEvent,
  ThreadState
} from '../../shared/types'
import type { ThreadBackend, ThreadEventSink } from './types'

export const FAKE_SESSION: SessionSummary = {
  sessionId: 'fake-session-1',
  title: 'An earlier conversation',
  lastModified: Date.UTC(2026, 0, 15, 10, 0, 0)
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

/** Modes in which a file edit is not asked about, as in Claude Code. */
const EDITS_WITHOUT_ASKING: readonly string[] = ['acceptEdits', 'bypassPermissions']

class Interrupted extends Error {}
class ScriptedFailure extends Error {}

interface FakeThread {
  id: string
  cwd: string
  sessionId: string
  mode: PermissionModeName
  state: ThreadState
  /** Turns wait for each other, like messages sent to a busy thread. */
  queue: Promise<void>
  /** The turn that is running, if any. Aborting it is what Stop does. */
  turn: AbortController | undefined
  pending: Map<string, (allow: boolean) => void>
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
  ask(toolName: string, input: unknown, title?: string): Promise<boolean>
  pause(steps?: number): Promise<void>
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
      (await s.ask('Write', input, 'Claude wants to write hello.txt'))
    await s.say(allowed ? 'I wrote hello.txt.' : 'I did not write the file.')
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

export class FakeBackend implements ThreadBackend {
  private threads = new Map<string, FakeThread>()
  private readonly stepMs: number

  constructor(
    private readonly emit: ThreadEventSink,
    options: FakeOptions = {}
  ) {
    this.stepMs = options.stepMs ?? 12
  }

  async start(options: StartThreadOptions): Promise<string> {
    const id = randomUUID()
    const thread: FakeThread = {
      id,
      cwd: options.cwd,
      sessionId: options.resume ?? `fake-session-${id.slice(0, 8)}`,
      mode: options.permissionMode ?? 'default',
      state: 'idle',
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
    this.setState(thread, 'running')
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

  resolveApproval(threadId: string, requestId: string, allow: boolean): void {
    this.mustGet(threadId).pending.get(requestId)?.(allow)
  }

  async listSessions(): Promise<SessionSummary[]> {
    return [FAKE_SESSION]
  }

  async history(_dir: string, sessionId: string): Promise<SessionHistory> {
    if (sessionId !== FAKE_SESSION.sessionId) throw new Error(`No session ${sessionId}.`)
    return FAKE_HISTORY
  }

  closeAll(): void {
    for (const thread of this.threads.values()) {
      thread.turn?.abort()
      for (const timer of thread.tasks.values()) clearInterval(timer)
    }
    this.threads.clear()
  }

  private mustGet(threadId: string): FakeThread {
    const thread = this.threads.get(threadId)
    if (!thread) throw new Error(`Unknown thread ${threadId}`)
    return thread
  }

  private setState(thread: FakeThread, state: ThreadState): void {
    if (thread.state === state || !this.threads.has(thread.id)) return
    thread.state = state
    this.emit(thread.id, { kind: 'state', state })
  }

  private scenarioFor(text: string, images: number): Scenario {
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
    this.setState(thread, 'running')
    // Claude Code announces the session at the start of every turn.
    this.emit(thread.id, {
      kind: 'init',
      sessionId: thread.sessionId,
      model: 'fake-model',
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
        this.setState(thread, 'error')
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
    // The turn is over, but the thread is not idle while something runs alongside.
    if (thread.tasks.size > 0) this.setState(thread, 'background')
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
        new Promise<boolean>((resolve, reject) => {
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
          thread.pending.set(requestId, (allow) => {
            settle()
            this.setState(thread, thread.pending.size > 0 ? 'waiting' : 'running')
            resolve(allow)
          })
          signal.addEventListener('abort', onAbort, { once: true })
          this.emit(thread.id, { kind: 'approval', requestId, toolName, input, title })
          this.setState(thread, 'waiting')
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
    if (!followUp) {
      this.setState(thread, 'idle')
      return
    }
    thread.queue = thread.queue.then(() => this.runTurn(thread, (s) => s.say(followUp())))
  }
}
