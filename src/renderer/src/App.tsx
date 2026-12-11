import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import type {
  ImageAttachment,
  ImageMediaType,
  PermissionModeName,
  SessionSummary,
  SlashCommandInfo,
  SmokeReport,
  TaskBoard as Board,
  ThreadEventEnvelope,
  Workspace
} from '../../shared/types'
import {
  MODES,
  STATE_LABEL,
  folderName,
  matchCommands,
  modeAfterPlan,
  reducer,
  runningTasks,
  waitingIn,
  slashOptionId,
  slashQuery,
  toolSummary,
  type Item,
  type SessionFacts
} from './model'
import { ApprovalCard } from './Approvals'
import { Prose } from './Prose'
import { SlashMenu } from './SlashMenu'
import { TaskBoard } from './TaskBoard'
import { taskOptions } from './tasks-model'
import { TaskPanel } from './TaskPanel'

const IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
const MAX_IMAGES = 5
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const SLASH_MENU_ID = 'slash-menu'

/** What is in front in a workspace: the selected thread, and whether it or the board shows. */
interface Front {
  activeId?: string
  view: 'board' | 'thread'
}
const NO_FRONT: Front = { view: 'board' }
const NO_BOARD: Board = { dir: null, tasks: [] }

/** The message of an error, without the wrapping Electron adds to errors from the main process. */
function reasonOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

interface Attachment {
  id: string
  mediaType: ImageMediaType
  dataUrl: string
}

function ToolRow({
  item,
  cwd
}: {
  item: Extract<Item, { kind: 'tool' }>
  cwd: string
}): React.JSX.Element {
  const summary = toolSummary(item.input, cwd)
  return (
    <details className="tool">
      <summary>
        <span className="tool-name">
          {item.fromSubagent ? 'Subagent · ' : ''}
          {item.name}
        </span>
        {summary && <span className="tool-summary">{summary}</span>}
      </summary>
      <pre>{JSON.stringify(item.input, null, 2)}</pre>
    </details>
  )
}

function SessionRow({ facts }: { facts: SessionFacts }): React.JSX.Element {
  const servers =
    facts.mcpServers.length === 0
      ? 'None listed when the session started'
      : facts.mcpServers.map((s) => `${s.name} (${s.status})`).join(', ')
  return (
    <details className="session">
      <summary>Session started with {facts.model}</summary>
      <dl>
        <dt>Session</dt>
        <dd className="mono">{facts.sessionId}</dd>
        <dt>Claude Code</dt>
        <dd>{facts.claudeCodeVersion}</dd>
        <dt>Loaded</dt>
        <dd>
          {facts.tools} tools, {facts.skills} skills, {facts.slashCommands} slash commands
        </dd>
        <dt>MCP servers</dt>
        <dd>{servers}</dd>
      </dl>
    </details>
  )
}

function UserTurn({ item }: { item: Extract<Item, { kind: 'user' }> }): React.JSX.Element {
  return (
    <div className="turn-user">
      {item.images.length > 0 && (
        <div className="turn-images">
          {item.images.map((src, index) => (
            <img key={index} src={src} alt={`Image ${index + 1} sent with this message`} />
          ))}
        </div>
      )}
      {item.text}
      {item.pastImages > 0 && (
        <div className="quiet">
          {item.pastImages} {item.pastImages === 1 ? 'image' : 'images'} sent with this message
        </div>
      )}
    </div>
  )
}

// One smoke run per window, even though React runs effects twice in development.
let smokeRegistered = false

function App(): React.JSX.Element {
  const [allThreads, dispatch] = useReducer(reducer, [])
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  // The workspace in front. Everything below it shows only what belongs to it.
  const [workspaceId, setWorkspaceId] = useState('')
  const [fronts, setFronts] = useState<Record<string, Front>>({})
  const [boards, setBoards] = useState<Record<string, Board>>({})
  const threads = allThreads.filter((t) => t.workspaceId === workspaceId)
  const { activeId, view } = fronts[workspaceId] ?? NO_FRONT
  const board = boards[workspaceId] ?? NO_BOARD
  const [folder, setFolder] = useState('')
  const [home, setHome] = useState('')
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [sessionsNote, setSessionsNote] = useState<string>()
  const [startNote, setStartNote] = useState<string>()
  // Why a thread kept from an earlier run could not be opened, per thread.
  const [openErrors, setOpenErrors] = useState<Record<string, string>>({})
  const opening = useRef(new Set<string>())
  const [draft, setDraft] = useState('')
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [attachNote, setAttachNote] = useState<string>()
  const [now, setNow] = useState(() => Date.now())
  // The highlighted row of the "/" menu, kept only for the text it was set on.
  const [menuPick, setMenuPick] = useState({ query: '', index: 0 })
  // The draft on which Esc closed the menu. Typing anything else opens it again.
  const [menuClosedOn, setMenuClosedOn] = useState<string>()
  const streamRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const stickToBottom = useRef(true)
  const smoke = useRef<
    | { threadId?: string; deltas: number; text: string; rawTypes: Record<string, number> }
    | undefined
  >(undefined)

  const active = threads.find((t) => t.id === activeId)
  const showBoard = view === 'board' || !active
  const setFront = (inWorkspace: string, front: Front): void =>
    setFronts((current) => ({ ...current, [inWorkspace]: front }))
  const showThread = (id: string): void => {
    stickToBottom.current = true
    setFront(workspaceId, { activeId: id, view: 'thread' })
  }
  const switchWorkspace = (id: string): void => {
    stickToBottom.current = true
    setWorkspaceId(id)
    void window.api.setActiveWorkspace(id)
  }
  const readTaskFile = useCallback(
    (folder: string, file: string) => window.api.readTaskFile(workspaceId, folder, file),
    [workspaceId]
  )
  const busy = active?.state === 'running' || active?.state === 'waiting'
  const anyTaskRunning = allThreads.some((t) => runningTasks(t).length > 0)

  const slash = active ? slashQuery(draft) : undefined
  const commandsLoading = slash !== undefined && active?.commands === undefined
  const matches = slash === undefined ? [] : matchCommands(active?.commands ?? [], slash)
  const menuOpen =
    slash !== undefined && menuClosedOn !== draft && (commandsLoading || matches.length > 0)
  const menuIndex = menuPick.query === slash ? Math.min(menuPick.index, matches.length - 1) : 0

  useEffect(() => {
    void window.api.homeDir().then((dir) => {
      setHome(dir)
      setFolder((current) => current || dir)
    })
  }, [])

  // The workspaces, and the task board of each: read once, then followed as
  // the files change on disk, also for the workspace that is not in front.
  useEffect(() => {
    void window.api.listWorkspaces().then((list) => {
      setWorkspaces(list.workspaces)
      setWorkspaceId(list.activeId)
      for (const workspace of list.workspaces) {
        void window.api
          .getTaskBoard(workspace.id)
          .then((read) => setBoards((current) => ({ ...current, [workspace.id]: read })))
      }
    })
    return window.api.onTaskBoard((change) =>
      setBoards((current) => ({ ...current, [change.workspaceId]: change.board }))
    )
  }, [])

  // The threads the app remembers from earlier runs come back in the list.
  useEffect(() => {
    void window.api.listThreads().then((listed) => dispatch({ type: 'listed', threads: listed }))
  }, [])

  // A clock for the running time shown on each subagent. It only ticks while one runs.
  useEffect(() => {
    if (!anyTaskRunning) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [anyTaskRunning])

  useEffect(() => {
    const onEvent = ({ threadId, event }: ThreadEventEnvelope): void => {
      dispatch({ type: 'event', id: threadId, event, at: Date.now() })

      const run = smoke.current
      if (!run || run.threadId !== threadId) return
      if (event.kind === 'delta') {
        run.deltas += 1
        run.text += event.text
      } else if (event.kind === 'raw') {
        const key = event.subtype ? `${event.type}/${event.subtype}` : event.type
        run.rawTypes[key] = (run.rawTypes[key] ?? 0) + 1
      } else if (event.kind === 'result' || event.kind === 'error') {
        const ok = event.kind === 'result' && !event.isError
        const resultText = event.kind === 'result' ? event.text : event.message
        // Give React a moment to paint, so the report reflects what is on screen.
        setTimeout(() => {
          const report: SmokeReport = {
            ok,
            deltas: run.deltas,
            streamedText: run.text,
            resultText,
            domText: streamRef.current?.textContent ?? '',
            rawTypes: run.rawTypes
          }
          window.api.smokeReport(report)
        }, 300)
      }
    }
    return window.api.onThreadEvent(onEvent)
  }, [])

  useEffect(() => {
    if (smokeRegistered) return
    smokeRegistered = true
    window.api.onSmokeRun(async (run) => {
      smoke.current = { deltas: 0, text: '', rawTypes: {} }
      try {
        const { activeId: inWorkspace } = await window.api.listWorkspaces()
        const id = await window.api.startThread({
          workspaceId: inWorkspace,
          cwd: run.cwd,
          title: 'Smoke test'
        })
        smoke.current.threadId = id
        dispatch({
          type: 'created',
          id,
          workspaceId: inWorkspace,
          cwd: run.cwd,
          title: 'Smoke test'
        })
        setWorkspaceId(inWorkspace)
        setFront(inWorkspace, { activeId: id, view: 'thread' })
        dispatch({ type: 'userMessage', id, text: run.prompt, images: [] })
        await window.api.send(id, run.prompt)
      } catch (error) {
        // A thread that cannot even start must fail the smoke run, not hang it.
        window.api.smokeReport({
          ok: false,
          deltas: 0,
          streamedText: '',
          resultText: error instanceof Error ? error.message : String(error),
          domText: '',
          rawTypes: {}
        })
      }
    })
  }, [])

  // Follow new output only while the reader is already at the bottom.
  useEffect(() => {
    const el = streamRef.current
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight
  }, [active?.items.length, active?.streaming, active?.approvals.length, activeId])

  const onStreamScroll = (): void => {
    const el = streamRef.current
    if (el) stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }

  const startThread = async (resume?: SessionSummary): Promise<void> => {
    const cwd = folder.trim()
    if (!cwd || !workspaceId) return
    const title = resume ? resume.title : `New thread in ${folderName(cwd)}`
    setStartNote(undefined)
    let id: string
    try {
      id = await window.api.startThread({ workspaceId, cwd, title, resume: resume?.sessionId })
    } catch (error) {
      setStartNote(`The thread was not started: ${reasonOf(error)}`)
      return
    }
    dispatch({ type: 'created', id, workspaceId, cwd, title })
    showThread(id)
    if (!resume) return
    try {
      const history = await window.api.sessionHistory(cwd, resume.sessionId)
      dispatch({ type: 'history', id, history })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      dispatch({
        type: 'note',
        id,
        tone: 'error',
        text: `Past messages could not be loaded: ${reason}. The thread itself still has them.`
      })
    }
  }

  /** Starts a thread kept from an earlier run and brings its past messages into the window. */
  const openThread = async (id: string, wasInterrupted: boolean): Promise<void> => {
    if (opening.current.has(id)) return
    opening.current.add(id)
    setOpenErrors((current) => {
      const next = { ...current }
      delete next[id]
      return next
    })
    try {
      const opened = await window.api.openThread(id)
      if (opened.history) {
        dispatch({ type: 'history', id, history: opened.history, wasInterrupted })
      } else {
        dispatch({ type: 'opened', id })
      }
      if (opened.historyError) {
        dispatch({
          type: 'note',
          id,
          tone: 'error',
          text: `Past messages could not be loaded: ${opened.historyError}. The thread itself still has them.`
        })
      }
    } catch (error) {
      setOpenErrors((current) => ({ ...current, [id]: reasonOf(error) }))
    } finally {
      opening.current.delete(id)
    }
  }

  // A remembered thread is opened when it is selected. One that was interrupted
  // waits for a click on Resume, and one that failed to open waits for "Try again".
  const toOpen =
    active && !active.loaded && active.state !== 'interrupted' && !openErrors[active.id]
      ? active.id
      : undefined
  useEffect(() => {
    if (toOpen) void openThread(toOpen, false)
  }, [toOpen])

  const closeThread = async (): Promise<void> => {
    if (!active) return
    const id = active.id
    try {
      await window.api.closeThread(id)
    } catch (error) {
      dispatch({
        type: 'note',
        id,
        tone: 'error',
        text: `The thread was not closed: ${reasonOf(error)}`
      })
      return
    }
    setFront(workspaceId, NO_FRONT)
    dispatch({ type: 'removed', id })
  }

  const setTasksDir = async (dir: string): Promise<void> => {
    try {
      const read = await window.api.setTasksDir(workspaceId, dir)
      setBoards((current) => ({ ...current, [workspaceId]: read }))
    } catch (error) {
      throw new Error(reasonOf(error), { cause: error })
    }
  }

  const linkTask = async (taskId: string | null): Promise<void> => {
    if (!active) return
    const id = active.id
    try {
      await window.api.linkThread(id, taskId)
      dispatch({ type: 'linked', id, taskId })
    } catch (error) {
      dispatch({
        type: 'note',
        id,
        tone: 'error',
        text: `The thread was not linked to the task: ${reasonOf(error)}`
      })
    }
  }

  const browse = async (): Promise<void> => {
    const picked = await window.api.pickFolder()
    if (picked) setFolder(picked)
  }

  const loadSessions = async (): Promise<void> => {
    setSessionsNote(undefined)
    try {
      const found = await window.api.listSessions(folder.trim())
      setSessions(found)
      if (found.length === 0) setSessionsNote('No past session in this folder.')
    } catch (error) {
      setSessions([])
      const reason = error instanceof Error ? error.message : String(error)
      setSessionsNote(`Past sessions could not be listed: ${reason}`)
    }
  }

  const addImage = (file: File): void => {
    if (file.size > MAX_IMAGE_BYTES) {
      setAttachNote('That image is larger than 5 MB and was not added.')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      setAttachments((current) => {
        if (current.length >= MAX_IMAGES) {
          setAttachNote(`A message carries at most ${MAX_IMAGES} images.`)
          return current
        }
        return [
          ...current,
          {
            id: crypto.randomUUID(),
            mediaType: file.type as ImageMediaType,
            dataUrl: String(reader.result)
          }
        ]
      })
    }
    reader.readAsDataURL(file)
  }

  const onPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>): void => {
    const files = Array.from(event.clipboardData.items)
      .filter((entry) => entry.kind === 'file' && IMAGE_TYPES.includes(entry.type))
      .map((entry) => entry.getAsFile())
      .filter((file): file is File => file !== null)
    if (files.length === 0) return
    // Images become attachments. Pasted text is left to the text box as usual.
    event.preventDefault()
    setAttachNote(undefined)
    files.forEach(addImage)
  }

  const send = async (): Promise<void> => {
    const text = draft.trim()
    if (!active || (!text && attachments.length === 0)) return
    const images: ImageAttachment[] = attachments.map((a) => ({
      mediaType: a.mediaType,
      base64: a.dataUrl.slice(a.dataUrl.indexOf(',') + 1)
    }))
    const shown = attachments.map((a) => a.dataUrl)
    setDraft('')
    setAttachments([])
    setAttachNote(undefined)
    stickToBottom.current = true
    dispatch({ type: 'userMessage', id: active.id, text, images: shown })
    try {
      await window.api.send(active.id, text, images)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      dispatch({
        type: 'note',
        id: active.id,
        tone: 'error',
        text: `The message was not sent: ${reason}`
      })
    }
  }

  const pickCommand = (command: SlashCommandInfo): void => {
    // The space ends the name: the menu closes and arguments can follow.
    setDraft(`/${command.name} `)
    inputRef.current?.focus()
  }

  /** Keys the "/" menu takes before the message box does. True when it took one. */
  const menuKey = (event: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!menuOpen || slash === undefined) return false
    if (event.key === 'Escape') {
      event.preventDefault()
      setMenuClosedOn(draft)
      return true
    }
    if (matches.length === 0) return false
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      setMenuPick({
        query: slash,
        index: (menuIndex + step + matches.length) % matches.length
      })
      return true
    }
    const chosen = matches[menuIndex]
    if (event.key === 'Tab' && !event.shiftKey) {
      event.preventDefault()
      pickCommand(chosen)
      return true
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      // A name already typed in full is sent as it is. Otherwise Enter completes it.
      if (chosen.name.toLowerCase() === slash) return false
      event.preventDefault()
      pickCommand(chosen)
      return true
    }
    return false
  }

  const stop = (): void => {
    if (!active || !busy) return
    dispatch({ type: 'stopRequested', id: active.id })
    void window.api.interrupt(active.id)
  }

  const changeMode = async (mode: PermissionModeName): Promise<void> => {
    if (!active) return
    await window.api.setPermissionMode(active.id, mode)
    dispatch({ type: 'mode', id: active.id, mode })
  }

  const modeOptions =
    active?.mode && !MODES.some((m) => m.value === active.mode)
      ? [...MODES, { value: active.mode as PermissionModeName, label: active.mode }]
      : MODES

  const unrendered = active ? Object.values(active.rawTypes).reduce((a, b) => a + b, 0) : 0

  return (
    <div className="app">
      <aside className="rail">
        <div className="brand">AmorIDE</div>

        <div className="workspaces" role="tablist" aria-label="Workspaces">
          {workspaces.map((workspace) => {
            const waiting = workspace.id === workspaceId ? 0 : waitingIn(allThreads, workspace.id)
            return (
              <button
                key={workspace.id}
                type="button"
                role="tab"
                aria-selected={workspace.id === workspaceId}
                onClick={() => switchWorkspace(workspace.id)}
                data-testid="workspace"
                data-workspace={workspace.id}
              >
                {workspace.name}
                {waiting > 0 && (
                  <span
                    className="state"
                    data-state="waiting"
                    title={`${waiting} ${waiting === 1 ? 'thread needs' : 'threads need'} you there`}
                    data-testid="workspace-waiting"
                  >
                    {waiting}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        <button
          type="button"
          className="rail-nav"
          aria-current={showBoard ? 'true' : undefined}
          onClick={() => setFront(workspaceId, { activeId, view: 'board' })}
          data-testid="show-board"
        >
          Tasks
          {board.tasks.length > 0 && <span className="quiet">{board.tasks.length}</span>}
        </button>

        <form
          className="new-thread"
          onSubmit={(e) => {
            e.preventDefault()
            void startThread()
          }}
        >
          <label htmlFor="folder">Folder</label>
          <div className="folder-row">
            <input
              id="folder"
              className="mono"
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              spellCheck={false}
              data-testid="folder-input"
            />
            <button type="button" onClick={() => void browse()}>
              Browse
            </button>
          </div>
          <button type="submit" className="primary" data-testid="new-thread">
            Start a thread
          </button>
          {startNote && (
            <p className="note error" data-testid="start-note">
              {startNote}
            </p>
          )}
        </form>

        <nav className="threads" aria-label="Threads">
          {threads.length === 0 && <p className="quiet">Threads you start appear here.</p>}
          {threads.map((t) => {
            const side = runningTasks(t).length
            return (
              <button
                key={t.id}
                className="thread-row"
                data-testid="thread-row"
                data-state={t.state}
                aria-current={t.id === activeId && !showBoard ? 'true' : undefined}
                onClick={() => showThread(t.id)}
              >
                <span className="thread-title">{t.title}</span>
                <span className="thread-meta">
                  <span className="state" data-state={t.state}>
                    {STATE_LABEL[t.state]}
                  </span>
                  {side > 0 && <span className="thread-side">{side} alongside</span>}
                  <span className="thread-folder">{folderName(t.cwd)}</span>
                </span>
              </button>
            )
          })}
        </nav>

        <details className="past">
          <summary data-testid="past-sessions">Past sessions in this folder</summary>
          <button type="button" onClick={() => void loadSessions()} data-testid="show-sessions">
            Show sessions
          </button>
          {sessionsNote && <p className="quiet">{sessionsNote}</p>}
          {sessions.map((s) => (
            <button
              key={s.sessionId}
              className="session-row"
              onClick={() => void startThread(s)}
              data-testid="session-row"
            >
              <span className="thread-title">{s.title}</span>
              <span className="thread-folder">{new Date(s.lastModified).toLocaleString()}</span>
            </button>
          ))}
        </details>
      </aside>

      <main className="pane">
        {showBoard && (
          <TaskBoard
            key={workspaceId}
            board={board}
            threads={threads}
            home={home}
            onSetDir={setTasksDir}
            onPickFolder={() => window.api.pickFolder()}
            onOpenThread={showThread}
            readFile={readTaskFile}
          />
        )}
        {!showBoard && active && (
          <>
            <header className="pane-header" data-testid="header">
              <div className="pane-title">
                <h1>{active.title}</h1>
                <span className="mono path" title={active.cwd}>
                  {home && active.cwd.startsWith(`${home}/`)
                    ? `~${active.cwd.slice(home.length)}`
                    : active.cwd}
                </span>
              </div>
              <div className="pane-actions">
                {(board.dir !== null || active.taskId !== null) && (
                  <label className="mode task-link">
                    <span>Task</span>
                    <select
                      value={active.taskId ?? ''}
                      onChange={(e) => void linkTask(e.target.value || null)}
                      data-testid="task-link"
                    >
                      <option value="">No task</option>
                      {taskOptions(board.tasks, active.taskId).map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <span className="state" data-state={active.state} data-testid="thread-state">
                  {STATE_LABEL[active.state]}
                </span>
                <button
                  type="button"
                  onClick={() => void closeThread()}
                  disabled={busy || active.state === 'background'}
                  title={
                    busy || active.state === 'background'
                      ? 'Stop the thread first.'
                      : "Removes this thread from the list. The conversation stays in Claude Code's history, under past sessions."
                  }
                  data-testid="close-thread"
                >
                  Close thread
                </button>
              </div>
            </header>

            <div className={active.tasks.length > 0 ? 'pane-body with-tasks' : 'pane-body'}>
              <div className="pane-main">
                <div
                  className="stream"
                  ref={streamRef}
                  onScroll={onStreamScroll}
                  data-testid="messages"
                >
                  <div className="column">
                    {!active.loaded && (
                      <div className="asleep" data-testid="asleep">
                        {openErrors[active.id] ? (
                          <>
                            <p className="note error">
                              This thread could not be opened: {openErrors[active.id]}
                            </p>
                            <button
                              type="button"
                              onClick={() =>
                                void openThread(active.id, active.state === 'interrupted')
                              }
                            >
                              Try again
                            </button>
                          </>
                        ) : active.state === 'interrupted' ? (
                          <>
                            <p>
                              AmorIDE was closed while this thread was working. Resume opens it with
                              its messages. Nothing is sent to Claude until you write.
                            </p>
                            <button
                              type="button"
                              className="primary"
                              onClick={() => void openThread(active.id, true)}
                              data-testid="resume"
                            >
                              Resume
                            </button>
                          </>
                        ) : (
                          <p className="quiet">Opening this thread.</p>
                        )}
                      </div>
                    )}
                    {active.loaded && active.items.length === 0 && !active.streaming && (
                      <p className="quiet">Write the first message below.</p>
                    )}
                    {active.items.map((item, index) => {
                      switch (item.kind) {
                        case 'user':
                          return <UserTurn key={index} item={item} />
                        case 'assistant':
                          return <Prose key={index} text={item.text} />
                        case 'tool':
                          return <ToolRow key={index} item={item} cwd={active.cwd} />
                        case 'session':
                          return <SessionRow key={index} facts={item.facts} />
                        case 'note':
                          return (
                            <p
                              key={index}
                              className={item.tone === 'error' ? 'note error' : 'note'}
                            >
                              {item.text}
                            </p>
                          )
                      }
                    })}
                    {active.streaming && <Prose text={active.streaming} />}
                    {active.state === 'running' && !active.streaming && (
                      <p className="working">
                        <span className="pulse" aria-hidden="true" />
                        Claude is working
                      </p>
                    )}
                    {active.state === 'background' && (
                      <p className="working">
                        <span className="pulse" aria-hidden="true" />
                        Waiting for {runningTasks(active).length} to finish alongside. The thread
                        continues by itself.
                      </p>
                    )}
                  </div>
                </div>

                {active.approvals.length > 0 && (
                  <div className="dock">
                    {active.approvals.map((approval) => (
                      <ApprovalCard
                        key={approval.requestId}
                        approval={approval}
                        cwd={active.cwd}
                        modeAfterPlan={modeAfterPlan(active)}
                        onDecide={(decision) =>
                          void window.api.resolveApproval(active.id, approval.requestId, decision)
                        }
                      />
                    ))}
                  </div>
                )}

                <form
                  className="composer"
                  data-testid="composer"
                  hidden={!active.loaded}
                  onSubmit={(e) => {
                    e.preventDefault()
                    void send()
                  }}
                >
                  {attachments.length > 0 && (
                    <ul className="attachments" data-testid="attachments">
                      {attachments.map((a, index) => (
                        <li key={a.id}>
                          <img src={a.dataUrl} alt={`Pasted image ${index + 1}`} />
                          <button
                            type="button"
                            onClick={() =>
                              setAttachments((current) => current.filter((x) => x.id !== a.id))
                            }
                          >
                            Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {attachNote && <p className="note error">{attachNote}</p>}
                  <div className="composer-field">
                    {menuOpen && (
                      <SlashMenu
                        id={SLASH_MENU_ID}
                        commands={matches}
                        loading={commandsLoading}
                        activeIndex={menuIndex}
                        onHighlight={(index) => setMenuPick({ query: slash ?? '', index })}
                        onPick={pickCommand}
                      />
                    )}
                    <textarea
                      ref={inputRef}
                      value={draft}
                      onChange={(e) => {
                        setDraft(e.target.value)
                        setMenuClosedOn(undefined)
                      }}
                      onPaste={onPaste}
                      onKeyDown={(e) => {
                        if (menuKey(e)) return
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault()
                          void send()
                        } else if (e.key === 'Escape') {
                          stop()
                        }
                      }}
                      placeholder="Message Claude. Type / for skills and commands. Paste an image to attach it."
                      rows={3}
                      role="combobox"
                      aria-autocomplete="list"
                      aria-expanded={menuOpen}
                      aria-controls={menuOpen && !commandsLoading ? SLASH_MENU_ID : undefined}
                      aria-activedescendant={
                        menuOpen && matches.length > 0
                          ? slashOptionId(SLASH_MENU_ID, menuIndex)
                          : undefined
                      }
                      data-testid="composer-input"
                    />
                  </div>
                  <div className="composer-bar">
                    <label className="mode">
                      <span>Permissions</span>
                      <select
                        value={active.mode ?? ''}
                        onChange={(e) => void changeMode(e.target.value as PermissionModeName)}
                        data-testid="mode-select"
                      >
                        {!active.mode && <option value="">From your settings</option>}
                        {modeOptions.map((m) => (
                          <option key={m.value} value={m.value}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    {unrendered > 0 && (
                      <span
                        className="quiet unrendered"
                        title={Object.entries(active.rawTypes)
                          .map(([type, count]) => `${type}: ${count}`)
                          .join('\n')}
                      >
                        {unrendered} {unrendered === 1 ? 'event' : 'events'} not shown yet
                      </span>
                    )}
                    <span className="spacer" />
                    <span className="quiet keys">
                      {menuOpen
                        ? 'Enter or Tab picks, Esc closes the list'
                        : busy
                          ? 'Esc stops'
                          : 'Enter sends, Shift+Enter adds a line'}
                    </span>
                    {busy && (
                      <button type="button" className="stop" onClick={stop} data-testid="stop">
                        Stop
                      </button>
                    )}
                    <button
                      className="primary"
                      type="submit"
                      disabled={!draft.trim() && attachments.length === 0}
                      data-testid="send"
                    >
                      Send
                    </button>
                  </div>
                </form>
              </div>

              {active.tasks.length > 0 && (
                <TaskPanel
                  tasks={active.tasks}
                  now={now}
                  onStop={(taskId) => void window.api.stopTask(active.id, taskId)}
                />
              )}
            </div>
          </>
        )}
      </main>
    </div>
  )
}

export default App
