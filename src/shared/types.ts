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
  /** "contract" for YAML frontmatter, "legacy" for the older bold lines, "mapped" when read through a mapping. */
  format: 'contract' | 'legacy' | 'mapped'
  /** The status as the file writes it, when that is free text a mapping turned into a status. */
  statusText?: string
  /** The task folder, as a full path. */
  folder: string
  /** The file the task was read from, relative to the folder. Missing when there is none. */
  entryFile?: string
  /** spec.md, when the folder has one and the task was not read from it. */
  specFile?: string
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

/** Where a field of a task is read from, in a mapping. */
export type MappingField =
  /** A key of the YAML frontmatter. */
  | { from: 'frontmatter'; key: string }
  /** The first line matching a regular expression; its first group is the value. */
  | { from: 'line'; pattern: string }
  /** The first "# Heading". */
  | { from: 'heading' }
  /** The file or folder name, without .md; with a pattern, its first group. */
  | { from: 'name'; pattern?: string }

/**
 * How a workspace's repo keeps its tasks, as the board needs them: written
 * by a mapping thread, checked and previewed, then kept by the app (never in
 * the repo). Described for Claude in docs/mapping.md.
 */
export interface TaskMapping {
  version: 1
  /** Where the tasks are, relative to the workspace folder ("." for the folder itself). */
  root: string
  /** A task is a folder (an entry file and maybe step files) or one file. */
  unit: 'folder' | 'file'
  /** A glob, relative to root, choosing the task folders or files: "*", "phase-*", "**\/T*.md". */
  match: string
  /** For a folder: the entry files to try, in order. */
  entry?: string[]
  /** For a folder: a glob, relative to the task folder, choosing its step files. */
  subtasks?: string
  /** Where each field of a task is read from. Missing ones: the name, the heading, from the steps. */
  fields: { id?: MappingField; title?: MappingField; status?: MappingField }
  /** The same for steps. Missing: as for tasks. */
  subtaskFields?: { id?: MappingField; title?: MappingField; status?: MappingField }
  /** Status values to board statuses: the first rule whose pattern (ignoring case) matches wins. */
  statuses: { match: string; status: Exclude<BoardStatus, 'unknown'> }[]
}

/** What a mapping finds, shown before a workspace is made with it. */
export interface MappingPreview {
  /** Why the mapping cannot be used. Empty when it can. */
  errors: string[]
  tasks: { id: string; title: string; status: BoardStatus; steps: number; problems: number }[]
  /** How many tasks have each status. */
  counts: Partial<Record<BoardStatus, number>>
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
  /**
   * How its tasks are read: the task contract (frontmatter, or the older bold
   * lines), the personal projects' READMEs, or a mapping written for its repo.
   */
  mapping: 'contract' | 'projects' | 'custom'
}

/** What I ask for when I make a workspace or change how it reads its tasks. */
export type MappingChoice = 'contract' | 'projects' | TaskMapping

/**
 * What a workspace kept of its layout when the app closed, to show it again:
 * the files view and the folders its terminals were in. Never what was typed.
 */
export interface WorkspaceLayout {
  files?: { root?: string; tabs: string[]; active?: string; expanded: string[] }
  /** The folder of each terminal of the panel, in tab order, and the one in front. */
  terminals?: { cwds: string[]; active: number; open: boolean }
  /** The folders of each thread's own terminals, by thread, and whether they showed. */
  threadTerminals?: Record<string, { cwds: string[]; open: boolean }>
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
  /** Left out: Claude Code picks the model from the user's settings. */
  model?: string
}

/** A model Claude Code offers, as it describes it. */
export interface ModelOption {
  /** What to ask Claude Code for: an alias like `opus`, or a full id. */
  value: string
  label: string
  description: string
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
  /** The model I chose for the thread. Null: the one from my settings. */
  model: string | null
  /** A turn ended and I have not opened the thread since. */
  unread: boolean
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

/** One entry of a folder, in the file tree. */
export interface FileEntry {
  name: string
  /** Full path. */
  path: string
  kind: 'dir' | 'file'
}

/** A file to show: its text, or why it is not shown. */
export type FileContent =
  | { kind: 'text'; text: string; size: number }
  | { kind: 'binary'; size: number }
  | { kind: 'too-large'; size: number }

/** How a search reads what is typed, as in VS Code. */
export interface SearchOptions {
  matchCase: boolean
  wholeWord: boolean
  /** What is typed is a regular expression, not plain text. */
  regex: boolean
  /** Files to include and to exclude: globs, separated by commas, like `src, *.ts, !*.test.ts`. */
  include: string
  exclude: string
}

export const PLAIN_SEARCH: SearchOptions = {
  matchCase: false,
  wholeWord: false,
  regex: false,
  include: '',
  exclude: ''
}

/** One line found by a search. */
export interface SearchHit {
  /** Relative to the folder searched. */
  file: string
  line: number
  text: string
}

/** A terminal of a workspace, or of one of its threads. */
export interface TerminalInfo {
  id: string
  workspaceId: string
  /** The thread it belongs to: its commands go there. Null for the workspace's own terminals. */
  threadId: string | null
  title: string
  /** The folder its shell is in, as last asked of the system. */
  cwd: string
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
  /** The mode the thread starts in. Left out: as any new thread. */
  mode?: PermissionModeName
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
  /** Makes a workspace on a folder, with how its tasks are read there, and puts it in front. */
  addWorkspace(name: string, folder: string, choice: MappingChoice): Promise<WorkspaceList>
  renameWorkspace(workspaceId: string, name: string): Promise<Workspace[]>
  /** Puts a workspace away. Its threads stay kept. */
  hideWorkspace(workspaceId: string): Promise<WorkspaceList>
  setWorkspaceMapping(
    workspaceId: string,
    choice: MappingChoice
  ): Promise<{ workspaces: Workspace[]; board: TaskBoard }>
  /** What a mapping would find in a folder, or why it cannot be used. */
  previewMapping(folder: string, mapping: unknown): Promise<MappingPreview>
  layout(workspaceId: string): Promise<WorkspaceLayout>
  saveLayout(workspaceId: string, layout: WorkspaceLayout): Promise<void>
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
  /** The models Claude Code offers. Asked of an open thread. */
  listModels(threadId: string): Promise<ModelOption[]>
  /** Switches the thread's model, from its next turn on. Null: back to the one from my settings. */
  setModel(threadId: string, model: string | null): Promise<void>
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
  /** A notification was clicked: the window shows that thread. */
  onShowThread(listener: (threadId: string) => void): () => void
  /** I opened the thread, or its answer came while it was open. */
  markSeen(threadId: string): Promise<void>
  /** Gives a thread another name in the list. */
  renameThread(threadId: string, title: string): Promise<void>
  /** Links a thread to a task by the task's id, or removes the link with null. */
  linkThread(threadId: string, taskId: string | null): Promise<void>
  /** Links a thread to a step of its task by the step's id, or to the whole task with null. */
  linkStep(threadId: string, stepId: string | null): Promise<void>
  /** The colours I gave the tasks of a workspace, by task id. Tasks not in it have their default. */
  /** The folders whose files a workspace shows: its threads' folders, its tasks folder, and the ones I added. */
  fileRoots(workspaceId: string): Promise<string[]>
  /** Asks for a folder to add to a workspace's file roots. Gives the roots back, unchanged if none was chosen. */
  addFileRoot(workspaceId: string): Promise<string[]>
  listFolder(dir: string): Promise<FileEntry[]>
  readFile(path: string): Promise<FileContent>
  searchFiles(
    root: string,
    query: string,
    options?: SearchOptions
  ): Promise<{ hits: SearchHit[]; more: boolean }>
  /** Every file under a folder, relative to it: what `@` offers. */
  allFiles(root: string): Promise<string[]>
  /** Which of these paths are files of the workspace; relative ones are taken from `cwd`. */
  existingFiles(paths: string[], cwd: string): Promise<string[]>
  revealFile(path: string): Promise<void>
  /** Follows the files of one folder; the window hears of changes through onFilesChanged. */
  watchFiles(root: string): Promise<void>
  onFilesChanged(listener: (root: string) => void): () => void
  /** Starts a terminal in a workspace, in `cwd`, or my home folder; with a thread, it is that thread's. */
  createTerminal(
    workspaceId: string,
    cwd: string | null,
    cols: number,
    rows: number,
    threadId?: string | null
  ): Promise<TerminalInfo>
  listTerminals(workspaceId: string): Promise<TerminalInfo[]>
  writeTerminal(id: string, data: string): Promise<void>
  resizeTerminal(id: string, cols: number, rows: number): Promise<void>
  /** Types a command into a terminal without running it, with a `cd` to `folder` first when the shell is elsewhere. */
  typeInTerminal(id: string, command: string, folder: string | null): Promise<void>
  closeTerminal(id: string): Promise<void>
  onTerminalData(listener: (message: { id: string; data: string }) => void): () => void
  onTerminalExit(listener: (message: { id: string; code: number }) => void): () => void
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
