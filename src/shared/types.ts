// Types shared by the main process, the preload bridge and the UI.
// Everything here must be plain data: it crosses the process boundary.

/**
 * 'background' means the turn is over but subagents or background commands of
 * the thread are still running. The thread starts a new turn by itself when
 * they finish.
 * 'interrupted' means the app was closed while the thread was busy.
 */
export type ThreadState = 'idle' | 'running' | 'waiting' | 'background' | 'interrupted' | 'error'

export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

/** An image the user pasted into a message. */
export interface ImageAttachment {
  mediaType: ImageMediaType
  base64: string
}

export type TaskKind = 'agent' | 'shell' | 'other'
export type TaskStatus = 'running' | 'completed' | 'failed' | 'stopped'

/**
 * A change to one subagent or background command of a thread.
 * Fields left out are unchanged.
 */
export interface TaskPatch {
  id: string
  /** The tool call that started it. Messages written by a subagent carry the same id. */
  toolUseId?: string
  /** The subagent that started it, when it was not the thread itself. */
  parentId?: string
  kind?: TaskKind
  title?: string
  agentType?: string
  status?: TaskStatus
  /** What it is doing right now, in Claude Code's own words. */
  activity?: string
  lastTool?: string
  toolUses?: number
  tokens?: number
  durationMs?: number
  /** Its final report. */
  summary?: string
}

/** One row of the "/" menu: a skill or a command the session can run. */
export interface SlashCommandInfo {
  /** Without the leading slash. */
  name: string
  description: string
  /** What to type after the name, for example "<file>". Empty when nothing is expected. */
  argumentHint: string
  aliases: string[]
  /** True for Claude Code's own commands, false for skills and custom commands. */
  builtin: boolean
}

/**
 * Where a task of the board stands. The first five are the task contract
 * (docs/spec.md section 7). "unknown" is for a file that does not say, or
 * says it in a way that cannot be read.
 */
export type BoardStatus = 'todo' | 'in-progress' | 'in-review' | 'done' | 'dropped' | 'unknown'

export interface BoardSubtask {
  id: string
  title: string
  status: BoardStatus
  /** Its file, relative to the task folder. */
  file: string
  /** The pull requests of this step, as full web addresses. */
  prs: string[]
  /** What could not be read in this file. Empty when all is well. */
  problems: string[]
}

/** One task of the board, read from a folder. */
export interface BoardTask {
  id: string
  title: string
  status: BoardStatus
  /** "contract" for YAML frontmatter, "legacy" for the older bold lines. */
  format: 'contract' | 'legacy'
  /** The task folder, as a full path. */
  folder: string
  /** The file the task was read from, relative to the folder. Missing when there is none. */
  entryFile?: string
  /** When the task was opened: its `created` field, an older "**Created:**" line, or the day its folder was made. */
  created?: string
  updated?: string
  /** The tickets of the task (one or several), as ids or web addresses. Empty when none is given. */
  jira: string[]
  prs: string[]
  subtasks: BoardSubtask[]
  /** Done subtasks over all subtasks, dropped ones left out. */
  progress: { done: number; total: number }
  /** What could not be read. The task is listed all the same. */
  problems: string[]
}

/** The tasks of a workspace, as read from its tasks folder. */
export interface TaskBoard {
  /** The folder the tasks are read from. Null until one is chosen. */
  dir: string | null
  tasks: BoardTask[]
  /** Why the folder itself could not be read. */
  error?: string
}

export type PermissionModeName =
  'default' | 'acceptEdits' | 'bypassPermissions' | 'plan' | 'dontAsk' | 'auto'

/** My answer to something a thread is waiting on me for. */
export type ApprovalDecision =
  | {
      allow: true
      /**
       * For a question from Claude: my answer to each question, by the question's
       * own text. Several choices are joined with ", ", as Claude Code expects.
       */
      answers?: Record<string, string>
      /** For a plan: the permission mode the thread goes on in. Left out: Claude Code decides. */
      mode?: PermissionModeName
    }
  | {
      allow: false
      /** What Claude is told. Left out: a plain "declined". */
      message?: string
    }

/** A separate space of work, with its own threads and its own tasks. */
export interface Workspace {
  id: string
  name: string
}

/** The workspaces of the app, and the one that was in front last. */
export interface WorkspaceList {
  workspaces: Workspace[]
  activeId: string
}

export interface StartThreadOptions {
  cwd: string
  /** The name shown in the thread list. */
  title: string
  /** Session id of an existing Claude Code session to continue. */
  resume?: string
  /** Left out: Claude Code picks the mode from the user's settings. */
  permissionMode?: PermissionModeName
}

/** What the window asks for when it starts a thread: the thread, and the workspace it belongs to. */
export interface NewThreadRequest extends StartThreadOptions {
  workspaceId: string
  /** The task the thread is about, by the task's id. Null or left out for no task. */
  taskId?: string | null
  /** The step (subtask) of that task, by its id. Ignored without a task. */
  stepId?: string | null
}

export type AssistantBlock =
  { type: 'text'; text: string } | { type: 'tool_use'; name: string; input: unknown }

export type ThreadEvent =
  | { kind: 'state'; state: ThreadState }
  | {
      kind: 'init'
      sessionId: string
      model: string
      cwd: string
      permissionMode: string
      claudeCodeVersion: string
      tools: number
      skills: string[]
      slashCommands: string[]
      mcpServers: { name: string; status: string }[]
    }
  | { kind: 'delta'; text: string }
  /** The permission mode changed during a turn, for example when a plan was approved. */
  | { kind: 'mode'; mode: string }
  | {
      kind: 'assistant'
      blocks: AssistantBlock[]
      fromSubagent: boolean
      /** For a subagent's message: the tool call that started that subagent. */
      parentToolUseId: string | null
    }
  | { kind: 'task'; patch: TaskPatch }
  /** The full list behind the "/" menu. A later one replaces the earlier one. */
  | { kind: 'commands'; commands: SlashCommandInfo[] }
  | { kind: 'approval'; requestId: string; toolName: string; input: unknown; title?: string }
  | { kind: 'approval_resolved'; requestId: string }
  | {
      kind: 'result'
      subtype: string
      isError: boolean
      durationMs: number
      text: string
    }
  | { kind: 'error'; message: string }
  /** Any SDK message the spike does not render yet. Kept to see what comes through. */
  | { kind: 'raw'; type: string; subtype?: string }

/** One thread of the list, as the app knows it without its messages. */
export interface ThreadSummary {
  id: string
  /** The workspace the thread belongs to. It never changes. */
  workspaceId: string
  title: string
  cwd: string
  state: ThreadState
  /** False for a thread kept from an earlier run and not opened yet in this one. */
  awake: boolean
  /** The task this thread is about, by the task's id. Null for no task. */
  taskId: string | null
  /** The step of that task the thread is about, by the step's id. Null for the whole task. */
  stepId: string | null
  /**
   * The task I was last asked about telling Claude, whatever I answered. Null
   * when I was never asked in this thread.
   */
  taskNoteFor: string | null
  /** When something last happened in the thread, in milliseconds since 1970. */
  lastActivity: number
  /** The permission mode the thread was last in, when one is known. */
  permissionMode: PermissionModeName | null
}

/** What comes back from opening a thread kept from an earlier run. */
export interface OpenedThread {
  /** Its past messages. Null when it never had a turn, or when they could not be read. */
  history: SessionHistory | null
  /** Why the past messages could not be read. The thread itself is open. */
  historyError?: string
  /**
   * Set when the thread was NOT opened: its session changed at this time, in
   * milliseconds since 1970, in VS Code or a terminal, and may still be in use
   * there. Asking again with `anyway` opens it.
   */
  changedOutside?: number
}

/** The sessions made outside the app that are in no workspace yet. */
export interface UnsortedSessions {
  /** Made in VS Code or a terminal, most recent first. Each says which folder it worked in. */
  sessions: SessionSummary[]
  /** How many more I hid by hand. */
  hidden: number
}

/** What the window asks for when it puts a past session into a workspace. */
export interface ImportSessionRequest {
  sessionId: string
  workspaceId: string
  /** The folder the session was listed for. Used when the session does not say where it worked. */
  dir?: string
  /** The task the thread is about, by the task's id. Null or left out for no task. */
  taskId?: string | null
}

export interface TaskBoardChange {
  workspaceId: string
  board: TaskBoard
}

export interface ThreadEventEnvelope {
  threadId: string
  event: ThreadEvent
}

export interface SessionSummary {
  sessionId: string
  title: string
  lastModified: number
  cwd?: string
}

/** One past message of a session, already reduced to what the UI shows. */
export type HistoryItem =
  | { kind: 'user'; text: string; images: number }
  | { kind: 'assistant'; text: string }
  | { kind: 'tool'; name: string; input: unknown; fromSubagent: boolean }
  | { kind: 'note'; text: string }

/** One page of a session's past messages. */
export interface SessionHistory {
  items: HistoryItem[]
  /**
   * How many older items come before these. It is also the position to ask
   * for the page before this one.
   */
  omitted: number
}

export interface SmokeRun {
  cwd: string
  prompt: string
}

export interface SmokeReport {
  ok: boolean
  deltas: number
  streamedText: string
  resultText: string
  domText: string
  rawTypes: Record<string, number>
}

/** The only functions the UI can call. Implemented in the preload script. */
export interface AmorApi {
  homeDir(): Promise<string>
  pickFolder(): Promise<string | null>
  listWorkspaces(): Promise<WorkspaceList>
  /** Remembers which workspace is in front, for the next start. */
  setActiveWorkspace(workspaceId: string): Promise<void>
  /** Every thread the app remembers, of every workspace, including those from earlier runs. */
  listThreads(): Promise<ThreadSummary[]>
  startThread(request: NewThreadRequest): Promise<string>
  /**
   * Starts a thread kept from an earlier run and returns its past messages.
   * Sends nothing to Claude. A thread whose session changed a moment ago
   * outside the app is not started unless `anyway` is true.
   */
  openThread(threadId: string, anyway?: boolean): Promise<OpenedThread>
  /** The page of past messages that comes before position `before`. */
  earlierHistory(threadId: string, before: number): Promise<SessionHistory>
  /** Removes a thread from the list. Its conversation stays in Claude Code's history. */
  closeThread(threadId: string): Promise<void>
  send(threadId: string, text: string, images?: ImageAttachment[]): Promise<void>
  interrupt(threadId: string): Promise<void>
  stopTask(threadId: string, taskId: string): Promise<void>
  setPermissionMode(threadId: string, mode: PermissionModeName): Promise<void>
  resolveApproval(threadId: string, requestId: string, decision: ApprovalDecision): Promise<void>
  listSessions(dir: string): Promise<SessionSummary[]>
  /** Sessions made in VS Code or a terminal that are in no workspace yet. */
  unsortedSessions(): Promise<UnsortedSessions>
  /**
   * Puts a past session into a workspace as a thread. The thread is not started
   * and nothing is sent: it opens when it is selected. A session that is a
   * thread already comes back as that thread.
   */
  importSession(request: ImportSessionRequest): Promise<ThreadSummary>
  /** Takes sessions off the unsorted list without making threads of them. */
  hideSessions(sessionIds: string[]): Promise<UnsortedSessions>
  /** Brings every hidden session back to the unsorted list. */
  unhideSessions(): Promise<UnsortedSessions>
  onThreadEvent(listener: (envelope: ThreadEventEnvelope) => void): () => void
  /** Gives a thread another name in the list. */
  renameThread(threadId: string, title: string): Promise<void>
  /** Links a thread to a task by the task's id, or removes the link with null. */
  linkThread(threadId: string, taskId: string | null): Promise<void>
  /** Links a thread to a step of its task by the step's id, or to the whole task with null. */
  linkStep(threadId: string, stepId: string | null): Promise<void>
  /** The colours I gave the tasks of a workspace, by task id. Tasks not in it have their default. */
  /** Each workspace's ticket link pattern, `{id}` standing for the ticket id. */
  ticketUrls(): Promise<Record<string, string | null>>
  /** Sets or clears (null or empty) a workspace's ticket link pattern. Gives all of them back. */
  setTicketUrl(workspaceId: string, pattern: string | null): Promise<Record<string, string | null>>
  taskColors(workspaceId: string): Promise<Record<string, string>>
  /** Gives a task a colour ("#rrggbb"), or its default back with null. Returns all the colours. */
  setTaskColor(
    workspaceId: string,
    taskId: string,
    color: string | null
  ): Promise<Record<string, string>>
  /** Opens the folder of a task on the board in Finder. */
  openTaskFolder(workspaceId: string, folder: string): Promise<void>
  /**
   * Remembers that I answered, yes or no, whether Claude is told about this
   * task in this thread, so that the question is asked once.
   */
  taskNoteAnswered(threadId: string, taskId: string): Promise<void>
  getTaskBoard(workspaceId: string): Promise<TaskBoard>
  /** Chooses the folder a workspace reads its tasks from, as a full path. Null for none. */
  setTasksDir(workspaceId: string, dir: string | null): Promise<TaskBoard>
  /** The text of a task's plan or subtask, without frontmatter. Only files of tasks on the board. */
  readTaskFile(workspaceId: string, folder: string, file: string): Promise<string>
  /** Called each time the tasks of a workspace change on disk. */
  onTaskBoard(listener: (change: TaskBoardChange) => void): () => void
  onSmokeRun(listener: (run: SmokeRun) => void): void
  smokeReport(report: SmokeReport): void
}
