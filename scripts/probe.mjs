// M0 probes: small experiments against the Agent SDK, without the UI.
// Each mode answers one question from docs/m0-findings.md and prints JSON.
//
//   node scripts/probe.mjs settings <folder>      Q2: what a session loads in that folder
//   node scripts/probe.mjs parity <empty folder>  Q9: questions, plan mode, slash commands
//   node scripts/probe.mjs resume <folder>        Q4: read and resume an existing session
//   node scripts/probe.mjs load <empty folder> 8  Q5: several threads at once, with memory
//   node scripts/probe.mjs commands <folder>      the list behind the "/" menu (no Claude call)
//
// Every mode makes real Claude calls on the machine's Claude Code login.

import {
  deleteSession,
  forkSession,
  getSessionMessages,
  listSessions,
  query
} from '@anthropic-ai/claude-agent-sdk'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { flatPng } from './lib/png.mjs'

function childEnv() {
  const env = { ...process.env }
  delete env.CLAUDECODE
  delete env.CLAUDE_CODE_ENTRYPOINT
  delete env.CLAUDE_CODE_SSE_PORT
  return env
}

const userMessage = (text) => ({
  type: 'user',
  message: { role: 'user', content: text },
  parent_tool_use_id: null
})

const short = (text, max = 160) => (text ?? '').replace(/\s+/g, ' ').slice(0, max)

/**
 * One turn on a fresh query. The input stream stays open until the turn ends,
 * so control calls (afterResult) can still be made on the live session.
 */
async function turn({ cwd, prompt, options = {}, onTool, afterResult }) {
  let release
  const hold = new Promise((r) => (release = r))
  async function* input() {
    yield userMessage(prompt)
    await hold
  }
  const types = {}
  const approvalsAsked = []
  const toolCalls = []
  let init
  let text = ''
  let result
  const started = Date.now()
  const q = query({
    prompt: input(),
    options: {
      cwd,
      env: childEnv(),
      systemPrompt: { type: 'preset', preset: 'claude_code' },
      canUseTool: async (name, toolInput) => {
        approvalsAsked.push(name)
        if (onTool) return onTool(name, toolInput)
        return { behavior: 'deny', message: 'This is a probe: no tool may run.' }
      },
      ...options
    }
  })
  try {
    for await (const m of q) {
      const key = m.subtype ? `${m.type}/${m.subtype}` : m.type
      types[key] = (types[key] ?? 0) + 1
      if (m.type === 'system' && m.subtype === 'init') init = m
      if (m.type === 'assistant') {
        for (const block of m.message.content) {
          if (block.type === 'text') text += block.text
          if (block.type === 'tool_use') toolCalls.push(block.name)
        }
      }
      if (m.type === 'result') {
        result = m
        if (afterResult) await afterResult(q)
        break
      }
    }
  } finally {
    release()
    q.close()
  }
  return { init, text, types, result, approvalsAsked, toolCalls, ms: Date.now() - started }
}

async function settings(folder) {
  let mcpAfter = []
  const r = await turn({
    cwd: folder,
    prompt: 'Say hello in one short sentence. Do not use any tool.',
    options: { permissionMode: 'plan' },
    afterResult: async (q) => {
      // Connectors can still be connecting when the session starts: ask again, a few times.
      for (let i = 0; i < 6; i++) {
        mcpAfter = await q.mcpServerStatus()
        if (!mcpAfter.some((s) => s.status === 'pending')) break
        await new Promise((res) => setTimeout(res, 2000))
      }
    }
  })
  const i = r.init
  return {
    folder,
    model: i?.model,
    permissionMode: i?.permissionMode,
    claudeCodeVersion: i?.claude_code_version,
    authSource: i?.apiKeySource,
    tools: i?.tools.length,
    skills: i?.skills.length,
    skillNames: i?.skills,
    slashCommands: i?.slash_commands.length,
    agents: i?.agents,
    plugins: i?.plugins?.map((p) => p.name),
    mcpAtStart: i?.mcp_servers,
    mcpAfterTurn: mcpAfter.map((s) => ({
      name: s.name,
      status: s.status,
      scope: s.scope,
      tools: s.tools?.length ?? 0
    })),
    mcpToolsInToolList: i?.tools.filter((t) => t.startsWith('mcp__')).length,
    reply: short(r.text),
    replyStartsWithCanary: r.text.trimStart().startsWith('Amaury —'),
    messageTypes: r.types,
    ms: r.ms
  }
}

async function parity(folder) {
  const out = {}

  // a. A question from Claude to the user.
  let asked
  const ask = await turn({
    cwd: folder,
    prompt:
      'Use the AskUserQuestion tool to ask me one question: tea or coffee (two options). ' +
      'Then reply with exactly: CHOICE=<the label I picked>.',
    options: { permissionMode: 'default' },
    onTool: (name, toolInput) => {
      if (name !== 'AskUserQuestion') return { behavior: 'deny', message: 'Probe: no tool.' }
      asked = toolInput
      const question = toolInput.questions[0]
      const picked = question.options[1].label
      return {
        behavior: 'allow',
        updatedInput: { ...toolInput, answers: { [question.question]: picked } }
      }
    }
  })
  out.question = {
    reachedTheApp: Boolean(asked),
    questionText: asked?.questions?.[0]?.question,
    options: asked?.questions?.[0]?.options?.map((o) => o.label),
    weAnswered: asked?.questions?.[0]?.options?.[1]?.label,
    reply: short(ask.text),
    approvalsAsked: ask.approvalsAsked,
    messageTypes: ask.types
  }

  // b. Plan mode: the plan must come to the app for approval.
  let plan
  const planned = await turn({
    cwd: folder,
    prompt:
      'Make a very short two-step plan to create a file named a.txt, then present it for approval.',
    options: { permissionMode: 'plan' },
    onTool: (name, toolInput) => {
      if (name === 'ExitPlanMode') plan = toolInput
      return { behavior: 'deny', message: 'Probe: the plan was received. Stop here.' }
    }
  })
  out.planMode = {
    planReachedTheApp: Boolean(plan),
    planKeys: plan ? Object.keys(plan) : [],
    planStart: short(plan?.plan, 120),
    approvalsAsked: planned.approvalsAsked,
    toolCalls: planned.toolCalls,
    fileCreated: false,
    messageTypes: planned.types
  }

  // c. A slash command typed as text.
  const slash = await turn({ cwd: folder, prompt: '/context', options: {} })
  out.slashCommand = {
    command: '/context',
    resultSubtype: slash.result?.subtype,
    resultStart: short(slash.result?.result, 200),
    assistantText: short(slash.text, 120),
    messageTypes: slash.types
  }

  return out
}

async function resume(folder) {
  const sessions = await listSessions({ dir: folder, limit: 300 })
  const candidates = sessions
    .filter((s) => (s.fileSize ?? 0) > 8000 && s.firstPrompt)
    .sort((a, b) => a.fileSize - b.fileSize)
  const pick = candidates[0]
  if (!pick) return { sessions: sessions.length, error: 'No session large enough to test with.' }

  const messages = await getSessionMessages(pick.sessionId, { dir: folder })
  const byType = {}
  for (const m of messages) byType[m.type] = (byType[m.type] ?? 0) + 1

  // Work on a copy, so the original session is never written to.
  const fork = await forkSession(pick.sessionId, { dir: folder, title: 'AmorIDE resume probe' })
  let answer
  try {
    answer = await turn({
      cwd: folder,
      prompt:
        'Without using any tool: quote the first six words of the very first message I sent ' +
        'in this conversation. Reply with the quote only.',
      options: { resume: fork.sessionId, permissionMode: 'plan' }
    })
  } finally {
    await deleteSession(fork.sessionId, { dir: folder })
  }
  return {
    sessionsListed: sessions.length,
    pickedFileSize: pick.fileSize,
    pickedLastModified: new Date(pick.lastModified).toISOString(),
    historyMessages: messages.length,
    historyByType: byType,
    firstPromptOnDisk: short(pick.firstPrompt, 60),
    resumedSameSession: answer.init?.session_id === fork.sessionId,
    claudeQuotedFirstMessage: short(answer.text, 80),
    forkDeleted: true
  }
}

function childProcesses() {
  let listing
  try {
    listing = execFileSync('pgrep', ['-P', String(process.pid)], { encoding: 'utf8' })
  } catch {
    return []
  }
  const pids = listing.split('\n').filter(Boolean)
  if (pids.length === 0) return []
  const rows = execFileSync('ps', ['-o', 'pid=,rss=,%cpu=,comm=', '-p', pids.join(',')], {
    encoding: 'utf8'
  })
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [pid, rss, cpu, ...comm] = line.trim().split(/\s+/)
      return { pid, rssMb: Math.round(Number(rss) / 1024), cpu: Number(cpu), comm: comm.join(' ') }
    })
  return rows.filter((row) => !/pgrep|ps$/.test(row.comm))
}

async function load(folder, count) {
  const threads = []
  let peak = { totalMb: 0, perThread: [] }
  const sample = () => {
    const rows = childProcesses()
    const totalMb = rows.reduce((sum, row) => sum + row.rssMb, 0)
    if (totalMb > peak.totalMb) peak = { totalMb, perThread: rows.map((row) => row.rssMb) }
    return rows
  }
  const timer = setInterval(sample, 1000)

  for (let n = 0; n < count; n++) {
    let release
    const hold = new Promise((r) => (release = r))
    async function* input() {
      yield userMessage(`Count from 1 to 120, one number per line, nothing else. No tools.`)
      await hold
    }
    const q = query({
      prompt: input(),
      options: {
        cwd: folder,
        env: childEnv(),
        systemPrompt: { type: 'preset', preset: 'claude_code' },
        includePartialMessages: true,
        permissionMode: 'plan'
      }
    })
    const thread = { n, q, release, states: ['running'], results: 0, deltas: 0, ms: 0 }
    const started = Date.now()
    // The loop keeps reading after the turn ends, as the app does: leaving it
    // would close the session, and the idle process could not be measured.
    thread.done = new Promise((turnEnded) => {
      void (async () => {
        for await (const m of q) {
          if (m.type === 'stream_event') thread.deltas++
          if (m.type === 'result') {
            thread.results++
            thread.states.push(m.is_error ? 'error' : 'idle')
            thread.ms = Date.now() - started
            turnEnded()
          }
        }
      })().catch(() => turnEnded())
    })
    threads.push(thread)
  }

  await Promise.all(threads.map((t) => t.done))
  clearInterval(timer)

  // All turns are over. The processes are still alive, waiting for the next message.
  await new Promise((res) => setTimeout(res, 6000))
  const idle = childProcesses()

  for (const t of threads) {
    t.release()
    t.q.close()
  }
  return {
    threads: count,
    allEndedIdle: threads.every((t) => t.states.join('>') === 'running>idle' && t.results === 1),
    allStreamed: threads.every((t) => t.deltas > 0),
    turnMs: threads.map((t) => t.ms),
    processesSeen: idle.length,
    peakWhileRunning: peak,
    idleAfterTurn: {
      totalMb: idle.reduce((sum, row) => sum + row.rssMb, 0),
      perThreadMb: idle.map((row) => row.rssMb),
      cpuPercent: idle.map((row) => row.cpu)
    },
    processName: idle[0]?.comm
  }
}

/** A message without the fields that only identify it. */
function withoutIds(message) {
  const copy = { ...message }
  delete copy.uuid
  delete copy.session_id
  delete copy.type
  return copy
}

/** Everything the SDK says about subagents and background tasks during one turn. */
async function tasks(folder) {
  const events = []
  const subagentMessages = {}
  const agentCalls = []
  let release
  const hold = new Promise((r) => (release = r))
  async function* input() {
    yield userMessage(
      'Do these three things, then give me a two-line summary. ' +
        '1) Launch two general-purpose subagents in parallel with the Agent tool: ' +
        'one lists the files in this folder, the other runs `echo one; echo two` with Bash. ' +
        '2) Run `sleep 4; echo bg-done` with Bash in the background. ' +
        '3) Wait for all of them.'
    )
    await hold
  }
  const q = query({
    prompt: input(),
    options: {
      cwd: folder,
      env: childEnv(),
      systemPrompt: { type: 'preset', preset: 'claude_code' },
      canUseTool: async (_name, toolInput) => ({ behavior: 'allow', updatedInput: toolInput })
    }
  })
  const started = Date.now()
  let text = ''
  let results = 0
  const running = new Set()
  try {
    for await (const m of q) {
      const at = Date.now() - started
      if (m.type === 'system' && String(m.subtype).startsWith('task_')) {
        events.push({ at, ...withoutIds(m), prompt: undefined, promptStart: short(m.prompt, 50) })
        if (m.subtype === 'task_started') running.add(m.task_id)
        if (m.subtype === 'task_notification') running.delete(m.task_id)
      } else if (m.type === 'system' && m.subtype === 'background_tasks_changed') {
        events.push({ at, ...withoutIds(m) })
      } else if (m.type === 'assistant') {
        if (m.parent_tool_use_id) {
          subagentMessages[m.parent_tool_use_id] = (subagentMessages[m.parent_tool_use_id] ?? 0) + 1
        } else {
          for (const block of m.message.content) {
            if (block.type === 'text') text += block.text
            if (block.type === 'tool_use' && (block.name === 'Agent' || block.name === 'Bash')) {
              agentCalls.push({ at, tool: block.name, id: block.id, input: block.input })
            }
          }
        }
      } else if (m.type === 'result') {
        // A turn can end while tasks still run in the background. The session
        // then starts a new turn by itself when they finish: keep listening.
        results++
        events.push({ at, subtype: 'RESULT', stillRunning: running.size })
        if (running.size === 0) break
      }
    }
  } finally {
    release()
    q.close()
  }
  return {
    ms: Date.now() - started,
    turnsSeen: results,
    toolCalls: agentCalls.map((c) => ({
      at: c.at,
      tool: c.tool,
      id: c.id,
      description: c.input.description,
      subagentType: c.input.subagent_type,
      background: c.input.run_in_background,
      command: c.input.command
    })),
    taskEvents: events,
    assistantMessagesPerSubagent: subagentMessages,
    reply: short(text, 200)
  }
}

/** A project skill, run by typing its name after a slash. */
async function skill(folder) {
  const dir = join(folder, '.claude', 'skills', 'hello-probe')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'SKILL.md'),
    '---\nname: hello-probe\ndescription: Probe skill. Use when the user types /hello-probe.\n---\n\n' +
      'Reply with exactly this line and nothing else: SKILL_PROBE_OK $ARGUMENTS\n'
  )
  const r = await turn({
    cwd: folder,
    prompt: '/hello-probe 42',
    options: { permissionMode: 'plan' }
  })
  return {
    skillListedAtStart: r.init?.skills.includes('hello-probe'),
    inSlashCommands: r.init?.slash_commands.includes('hello-probe'),
    reply: short(r.text),
    toolCalls: r.toolCalls,
    messageTypes: r.types
  }
}

/** An image sent inside a user message. */
async function image(folder) {
  const png = flatPng(48, [220, 30, 30]).toString('base64')
  let release
  const hold = new Promise((r) => (release = r))
  async function* input() {
    yield {
      type: 'user',
      message: {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } },
          { type: 'text', text: 'What colour is this image? Answer with one word.' }
        ]
      },
      parent_tool_use_id: null
    }
    await hold
  }
  const q = query({
    prompt: input(),
    options: {
      cwd: folder,
      env: childEnv(),
      systemPrompt: { type: 'preset', preset: 'claude_code' },
      permissionMode: 'plan'
    }
  })
  let text = ''
  let subtype
  try {
    for await (const m of q) {
      if (m.type === 'assistant') {
        for (const block of m.message.content) if (block.type === 'text') text += block.text
      }
      if (m.type === 'result') {
        subtype = m.subtype
        break
      }
    }
  } finally {
    release()
    q.close()
  }
  return { sentColour: 'red', reply: short(text, 80), resultSubtype: subtype }
}

/**
 * The list behind the "/" menu: can it be read before the first message, and
 * what does each row carry? No message is sent, so this makes no Claude call.
 */
async function commands(folder) {
  let release
  const hold = new Promise((r) => (release = r))
  // An input that stays open and never carries a message.
  const input = {
    [Symbol.asyncIterator]: () => ({
      next: () => hold.then(() => ({ value: undefined, done: true }))
    })
  }
  const q = query({
    prompt: input,
    options: {
      cwd: folder,
      env: childEnv(),
      systemPrompt: { type: 'preset', preset: 'claude_code' }
    }
  })
  const started = Date.now()
  try {
    const list = await q.supportedCommands()
    return {
      msToList: Date.now() - started,
      count: list.length,
      builtin: list.filter((c) => c.builtin).length,
      withArgumentHint: list.filter((c) => c.argumentHint).length,
      withAliases: list.filter((c) => c.aliases?.length).length,
      namesWithSpace: list.filter((c) => c.name.includes(' ')).length,
      longestDescription: Math.max(0, ...list.map((c) => c.description.length)),
      sample: list.slice(0, 6).map((c) => ({
        name: c.name,
        description: short(c.description, 70),
        argumentHint: c.argumentHint,
        builtin: c.builtin ?? false
      }))
    }
  } finally {
    release()
    q.close()
  }
}

const [mode, folderArg, extra] = process.argv.slice(2)
if (!mode || !folderArg) {
  console.error(
    'Usage: node scripts/probe.mjs <settings|parity|resume|load|tasks|skill|image|commands> <folder> [count]'
  )
  process.exit(2)
}
const folder = resolve(folderArg)
mkdirSync(folder, { recursive: true })

const modes = {
  settings: () => settings(folder),
  parity: () => parity(folder),
  resume: () => resume(folder),
  load: () => load(folder, Number(extra ?? 8)),
  tasks: () => tasks(folder),
  skill: () => skill(folder),
  image: () => image(folder),
  commands: () => commands(folder)
}
if (!modes[mode]) {
  console.error(`Unknown mode ${mode}`)
  process.exit(2)
}
try {
  const report = await modes[mode]()
  console.log('PROBE ' + JSON.stringify({ mode, ...report }, null, 2))
  process.exit(0)
} catch (error) {
  console.log('PROBE ' + JSON.stringify({ mode, error: String(error?.stack ?? error) }, null, 2))
  process.exit(1)
}
