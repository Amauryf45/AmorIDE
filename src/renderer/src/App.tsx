// The window: which workspace is in front, and in it the board, the unsorted
// sessions or one thread. Holds what the window knows and talks to the main
// process; the parts it shows are in their own files.

import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import type {
  PermissionModeName,
  SessionSummary,
  SmokeReport,
  TaskBoard as Board,
  ThreadEventEnvelope,
  ThreadSummary,
  UnsortedSessions,
  Workspace
} from '../../shared/types'
import { ApprovalCard } from './Approvals'
import { Composer, type OutgoingMessage } from './Composer'
import { Conversation } from './Conversation'
import { EMPTY_DRAFT, restore, toImages, withDraft, type Draft } from './drafts'
import {
  NOTE_ALONE_TEXT,
  folderName,
  modeAfterPlan,
  reducer,
  runningTasks,
  waitingIn,
  withTaskNote
} from './model'
import { NewThread } from './NewThread'
import { Sessions } from './Sessions'
import { TaskBoard } from './TaskBoard'
import { suggestTask, taskOptions, taskToTell } from './tasks-model'
import { TaskPanel } from './TaskPanel'
import { ThreadHeader } from './ThreadHeader'
import { ThreadList } from './ThreadList'

/** What is in front in a workspace: the selected thread, and what shows. */
interface Front {
  activeId?: string
  view: 'board' | 'thread' | 'sessions'
}
const NO_FRONT: Front = { view: 'board' }
const NO_BOARD: Board = { dir: null, tasks: [] }

/** The message of an error, without the wrapping Electron adds to errors from the main process. */
function reasonOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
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
  const [home, setHome] = useState('')
  const [now, setNow] = useState(() => Date.now())
  // The sessions made outside the app that are in no workspace yet. One list for the whole app.
  const [unsorted, setUnsorted] = useState<UnsortedSessions>()
  const [unsortedError, setUnsortedError] = useState<string>()
  // The task chosen for the next thread: an id, '' for no task, undefined while not chosen.
  const [newTask, setNewTask] = useState<string>()
  // Links that were offered and turned down, as "thread:task". Kept until the app closes.
  const [declined, setDeclined] = useState<string[]>([])
  // Why a thread kept from an earlier run could not be opened, per thread.
  const [openErrors, setOpenErrors] = useState<Record<string, string>>({})
  // What is written in each thread and not sent yet, by thread id.
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const opening = useRef(new Set<string>())
  const folderRef = useRef<HTMLInputElement>(null)
  const streamRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  // The height of the conversation before older messages were put above it.
  const heightBeforeEarlier = useRef<number | undefined>(undefined)
  const smoke = useRef<
    | { threadId?: string; deltas: number; text: string; rawTypes: Record<string, number> }
    | undefined
  >(undefined)

  const threads = allThreads.filter((t) => t.workspaceId === workspaceId)
  const { activeId, view } = fronts[workspaceId] ?? NO_FRONT
  const board = boards[workspaceId] ?? NO_BOARD
  const active = threads.find((t) => t.id === activeId)
  const showSessions = view === 'sessions'
  const showBoard = !showSessions && (view === 'board' || !active)
  const offered = active ? suggestTask(active, board.tasks) : undefined
  const suggestion =
    active && offered && !declined.includes(`${active.id}:${offered.id}`) ? offered : undefined
  const anyTaskRunning = allThreads.some((t) => runningTasks(t).length > 0)

  const setFront = (inWorkspace: string, front: Front): void =>
    setFronts((current) => ({ ...current, [inWorkspace]: front }))
  const showThread = (id: string): void => {
    stickToBottom.current = true
    setFront(workspaceId, { activeId: id, view: 'thread' })
  }
  const switchWorkspace = (id: string): void => {
    stickToBottom.current = true
    setWorkspaceId(id)
    // The tasks to choose from are not the same in the other workspace.
    setNewTask(undefined)
    void window.api.setActiveWorkspace(id)
  }
  const taskTitle = (taskId: string): string =>
    board.tasks.find((task) => task.id === taskId)?.title ?? taskId
  const readTaskFile = useCallback(
    (folder: string, file: string) => window.api.readTaskFile(workspaceId, folder, file),
    [workspaceId]
  )
  const readUnsorted = useCallback(async (): Promise<void> => {
    try {
      setUnsorted(await window.api.unsortedSessions())
      setUnsortedError(undefined)
    } catch (error) {
      setUnsortedError(reasonOf(error))
    }
  }, [])
  const updateDraft = (threadId: string, change: (current: Draft) => Draft): void =>
    setDrafts((current) => withDraft(current, threadId, change))
  const noteIn = (id: string, text: string): void =>
    dispatch({ type: 'note', id, tone: 'error', text })

  useEffect(() => {
    void window.api.homeDir().then(setHome)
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

  // The sessions to sort are counted at the start, and read again each time their list is shown.
  useEffect(() => {
    void readUnsorted()
  }, [readUnsorted, showSessions])

  // A clock: every second for the running time of a subagent, otherwise twice a
  // minute, which is enough for "5 min" in the thread list.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), anyTaskRunning ? 1000 : 30_000)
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

  /** Starts a thread in a folder, about the task chosen in the form. Throws with a reason fit to show. */
  const startThread = async (cwd: string): Promise<void> => {
    if (!workspaceId) return
    const taskId = newTask || null
    const task = board.tasks.find((candidate) => candidate.id === taskId)
    // A thread about a task is named after it: seven "New thread" rows tell nothing apart.
    const title = task?.title ?? `New thread in ${folderName(cwd)}`
    let id: string
    try {
      id = await window.api.startThread({ workspaceId, cwd, title, taskId })
    } catch (error) {
      throw new Error(reasonOf(error), { cause: error })
    }
    dispatch({ type: 'created', id, workspaceId, cwd, title, taskId, at: Date.now() })
    setNewTask(undefined)
    showThread(id)
  }

  /** Puts a thread the main process just made into the list, without opening it. */
  const listThread = (summary: ThreadSummary): void =>
    dispatch({ type: 'listed', threads: [summary] })

  /** From the unsorted list: the session becomes a thread of that workspace. Nothing is opened. */
  const addSession = async (session: SessionSummary, inWorkspace: string): Promise<void> => {
    try {
      listThread(
        await window.api.importSession({ sessionId: session.sessionId, workspaceId: inWorkspace })
      )
      await readUnsorted()
    } catch (error) {
      setUnsortedError(reasonOf(error))
    }
  }

  const hideSessions = async (sessionIds: string[]): Promise<void> => {
    try {
      setUnsorted(await window.api.hideSessions(sessionIds))
    } catch (error) {
      setUnsortedError(reasonOf(error))
    }
  }

  const unhideSessions = async (): Promise<void> => {
    try {
      setUnsorted(await window.api.unhideSessions())
    } catch (error) {
      setUnsortedError(reasonOf(error))
    }
  }

  /**
   * From the past sessions of the folder: the session becomes a thread of this
   * workspace and comes to the front, where it opens like any thread kept from
   * an earlier run. A session that is a thread already is shown where it is.
   * Throws with a reason fit to show.
   */
  const resumeSession = async (session: SessionSummary, dir: string): Promise<void> => {
    if (!workspaceId) return
    let summary: ThreadSummary
    try {
      summary = await window.api.importSession({
        sessionId: session.sessionId,
        workspaceId,
        dir,
        taskId: newTask || null
      })
    } catch (error) {
      throw new Error(reasonOf(error), { cause: error })
    }
    listThread(summary)
    setNewTask(undefined)
    stickToBottom.current = true
    if (summary.workspaceId !== workspaceId) {
      setWorkspaceId(summary.workspaceId)
      void window.api.setActiveWorkspace(summary.workspaceId)
    }
    setFront(summary.workspaceId, { activeId: summary.id, view: 'thread' })
    void readUnsorted()
  }

  /**
   * Starts a thread kept from an earlier run and brings its past messages into
   * the window. A thread whose session changed a moment ago outside the app is
   * held back, unless `anyway` says I was told and want it open.
   */
  const openThread = async (id: string, wasInterrupted: boolean, anyway = false): Promise<void> => {
    if (opening.current.has(id)) return
    opening.current.add(id)
    setOpenErrors((current) => {
      const next = { ...current }
      delete next[id]
      return next
    })
    try {
      const opened = await window.api.openThread(id, anyway)
      if (opened.changedOutside !== undefined) {
        dispatch({ type: 'changedOutside', id, at: opened.changedOutside })
        return
      }
      if (opened.history) {
        dispatch({ type: 'history', id, history: opened.history, wasInterrupted })
      } else {
        dispatch({ type: 'opened', id })
      }
      if (opened.historyError) {
        noteIn(
          id,
          `Past messages could not be loaded: ${opened.historyError}. The thread itself still has them.`
        )
      }
    } catch (error) {
      setOpenErrors((current) => ({ ...current, [id]: reasonOf(error) }))
    } finally {
      opening.current.delete(id)
    }
  }

  // A remembered thread is opened when it is selected. One that was interrupted
  // waits for a click on Resume, one whose session changed outside waits for
  // "Open it here", and one that failed to open waits for "Try again".
  const toOpen =
    active &&
    !active.loaded &&
    active.state !== 'interrupted' &&
    active.changedOutside === undefined &&
    !openErrors[active.id]
      ? active.id
      : undefined
  useEffect(() => {
    if (toOpen) void openThread(toOpen, false)
  }, [toOpen])

  /** Brings the page of messages before the ones shown, and keeps what I was reading in place. */
  const showEarlier = async (): Promise<void> => {
    if (!active || active.earlier === 0) return
    const id = active.id
    try {
      const history = await window.api.earlierHistory(id, active.earlier)
      heightBeforeEarlier.current = streamRef.current?.scrollHeight
      dispatch({ type: 'earlier', id, history })
    } catch (error) {
      noteIn(id, `Earlier messages could not be loaded: ${reasonOf(error)}`)
    }
  }

  // Messages put above the others push them down: the view is moved by as much.
  useLayoutEffect(() => {
    const el = streamRef.current
    const before = heightBeforeEarlier.current
    if (!el || before === undefined) return
    heightBeforeEarlier.current = undefined
    el.scrollTop += el.scrollHeight - before
  }, [active?.earlier])

  const closeThread = async (id: string): Promise<void> => {
    try {
      await window.api.closeThread(id)
    } catch (error) {
      noteIn(id, `The thread was not closed: ${reasonOf(error)}`)
      return
    }
    setFront(workspaceId, NO_FRONT)
    dispatch({ type: 'removed', id })
    setDrafts((current) => withDraft(current, id, () => EMPTY_DRAFT))
  }

  const setTasksDir = async (dir: string): Promise<void> => {
    try {
      const read = await window.api.setTasksDir(workspaceId, dir)
      setBoards((current) => ({ ...current, [workspaceId]: read }))
    } catch (error) {
      throw new Error(reasonOf(error), { cause: error })
    }
  }

  const rename = async (id: string, title: string): Promise<void> => {
    try {
      await window.api.renameThread(id, title)
      dispatch({ type: 'renamed', id, title })
    } catch (error) {
      noteIn(id, `The thread was not renamed: ${reasonOf(error)}`)
    }
  }

  /** From the board: the next thread will be about this task. Only the folder is left to choose. */
  const prepareThreadOn = (taskId: string): void => {
    setNewTask(taskId)
    folderRef.current?.focus()
    folderRef.current?.select()
  }

  const linkTask = async (id: string, taskId: string | null): Promise<void> => {
    try {
      await window.api.linkThread(id, taskId)
      dispatch({ type: 'linked', id, taskId })
    } catch (error) {
      noteIn(id, `The thread was not linked to the task: ${reasonOf(error)}`)
    }
  }

  /** Remembers, for the next run too, that I answered about telling Claude the task. */
  const taskNoteAnswered = (id: string, taskId: string): void => {
    dispatch({ type: 'taskNoteAnswered', id, taskId })
    // If keeping it fails, the question comes back once after a restart.
    window.api
      .taskNoteAnswered(id, taskId)
      .catch((error: unknown) =>
        noteIn(id, `Your answer about the task was not kept: ${reasonOf(error)}`)
      )
  }

  /**
   * Sends a message to a thread. A message that cannot be sent comes back to
   * the box, unless something new was written there meanwhile.
   */
  const send = async (id: string, message: OutgoingMessage): Promise<void> => {
    const { text, attachments, note } = message
    stickToBottom.current = true
    // A command must stay at the very start of a message, so nothing can go
    // before it: the note is then a message of its own, and the command follows
    // when Claude has answered it.
    const noteAlone = note !== undefined && text.startsWith('/')
    if (noteAlone) {
      dispatch({ type: 'userMessage', id, text: NOTE_ALONE_TEXT, images: [], note })
    }
    const shown = attachments.map((attachment) => attachment.dataUrl)
    dispatch({ type: 'userMessage', id, text, images: shown, note: noteAlone ? undefined : note })
    try {
      if (noteAlone) await window.api.send(id, withTaskNote(note, NOTE_ALONE_TEXT))
      const body = note && !noteAlone ? withTaskNote(note, text) : text
      await window.api.send(id, body, toImages(attachments))
    } catch (error) {
      noteIn(id, `The message was not sent: ${reasonOf(error)}. It is back in the message box.`)
      updateDraft(id, (current) => restore(current, { text, attachments }))
    }
  }

  const stop = (id: string): void => {
    dispatch({ type: 'stopRequested', id })
    void window.api.interrupt(id)
  }

  const changeMode = async (id: string, mode: PermissionModeName): Promise<void> => {
    await window.api.setPermissionMode(id, mode)
    dispatch({ type: 'mode', id, mode })
  }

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
        <button
          type="button"
          className="rail-nav"
          aria-current={showSessions ? 'true' : undefined}
          onClick={() => setFront(workspaceId, { activeId, view: 'sessions' })}
          data-testid="show-unsorted"
        >
          Unsorted sessions
          {unsorted !== undefined && unsorted.sessions.length > 0 && (
            <span className="quiet" data-testid="unsorted-count">
              {unsorted.sessions.length}
            </span>
          )}
        </button>

        <NewThread
          home={home}
          tasks={taskOptions(board.tasks, null)}
          task={newTask}
          onTask={setNewTask}
          onStart={startThread}
          onResume={resumeSession}
          folderRef={folderRef}
        >
          <ThreadList
            threads={threads}
            currentId={showBoard || showSessions ? undefined : activeId}
            now={now}
            taskTitle={taskTitle}
            onSelect={showThread}
          />
        </NewThread>
      </aside>

      <main className="pane">
        {showSessions && (
          <Sessions
            unsorted={unsorted}
            error={unsortedError}
            workspaces={workspaces}
            workspaceId={workspaceId}
            home={home}
            now={now}
            onAdd={(session, inWorkspace) => void addSession(session, inWorkspace)}
            onHide={(sessionIds) => void hideSessions(sessionIds)}
            onUnhide={() => void unhideSessions()}
          />
        )}
        {showBoard && (
          <TaskBoard
            key={workspaceId}
            board={board}
            threads={threads}
            home={home}
            onSetDir={setTasksDir}
            onPickFolder={() => window.api.pickFolder()}
            onOpenThread={showThread}
            onStartThread={prepareThreadOn}
            readFile={readTaskFile}
          />
        )}
        {!showBoard && !showSessions && active && (
          <>
            <ThreadHeader
              key={active.id}
              thread={active}
              home={home}
              tasks={board.tasks}
              showTaskLink={board.dir !== null || active.taskId !== null}
              suggestion={suggestion}
              onRename={(title) => void rename(active.id, title)}
              onLink={(taskId) => void linkTask(active.id, taskId)}
              onDecline={(taskId) =>
                setDeclined((current) => [...current, `${active.id}:${taskId}`])
              }
              onClose={() => void closeThread(active.id)}
            />

            <div className={active.tasks.length > 0 ? 'pane-body with-tasks' : 'pane-body'}>
              <div className="pane-main">
                <Conversation
                  thread={active}
                  now={now}
                  openError={openErrors[active.id]}
                  onOpen={(anyway) =>
                    void openThread(active.id, active.state === 'interrupted', anyway)
                  }
                  onEarlier={() => void showEarlier()}
                  streamRef={streamRef}
                  onScroll={onStreamScroll}
                />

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

                <Composer
                  key={active.id}
                  thread={active}
                  draft={drafts[active.id] ?? EMPTY_DRAFT}
                  onDraft={(change) => updateDraft(active.id, change)}
                  taskToAsk={taskToTell(active, board.tasks)}
                  onSend={(message) => void send(active.id, message)}
                  onAnswered={(taskId) => taskNoteAnswered(active.id, taskId)}
                  onStop={() => stop(active.id)}
                  onMode={(mode) => void changeMode(active.id, mode)}
                />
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
