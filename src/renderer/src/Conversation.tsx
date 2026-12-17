import { looksLikeMapping } from './mapping-guide'
import { openWorkspaceDialog } from './workspace-actions'
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { earlierHistory, wakeThread } from './actions'
import { runningTasks, toolSummary, type Item, type SessionFacts } from './model'
import { FileLink } from './FileLink'
import { sendToTerminal } from './terminal-actions'
import { Prose } from './Prose'
import { changedAgo } from './sessions-model'
import { useApp } from './store'
import { buttonClass } from './styles'

/** The languages of a code block that is a command to run. */
const SHELL = /^(bash|sh|shell|zsh|console|terminal)$/i

function ToolRow({
  item,
  cwd
}: {
  item: Extract<Item, { kind: 'tool' }>
  cwd: string
}): React.JSX.Element {
  const summary = toolSummary(item.input, cwd)
  const given = (item.input as { file_path?: unknown } | null)?.file_path
  const filePath = typeof given === 'string' ? given : undefined
  return (
    <details className="tool group text-[12.5px] text-quiet">
      <summary className="inline-flex max-w-full items-center gap-1.5 rounded-[5px] border border-hair px-2 py-[3px] hover:border-mark">
        <span className="tool-name font-semibold text-ink">
          {item.fromSubagent ? 'Subagent · ' : ''}
          {item.name}
        </span>
        {summary &&
          (filePath ? (
            <FileLink cwd={cwd} text={filePath} className="tool-summary truncate font-mono">
              {summary}
            </FileLink>
          ) : (
            <span className="tool-summary truncate font-mono">{summary}</span>
          ))}
      </summary>
      <pre className="mt-1.5 max-h-72 overflow-auto rounded-lg border border-hair bg-track p-3 font-mono text-[12px] text-ink">
        {JSON.stringify(item.input, null, 2)}
      </pre>
    </details>
  )
}

function SessionRow({ facts }: { facts: SessionFacts }): React.JSX.Element {
  const servers =
    facts.mcpServers.length === 0
      ? 'None listed when the session started'
      : facts.mcpServers.map((s) => `${s.name} (${s.status})`).join(', ')
  return (
    <details className="session text-[12px] text-quiet">
      <summary>Session started with {facts.model}</summary>
      <dl className="mt-1.5 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
        <dt>Session</dt>
        <dd className="m-0 font-mono">{facts.sessionId}</dd>
        <dt>Claude Code</dt>
        <dd className="m-0">{facts.claudeCodeVersion}</dd>
        <dt>Loaded</dt>
        <dd className="m-0">
          {facts.tools} tools, {facts.skills} skills, {facts.slashCommands} slash commands
        </dd>
        <dt>MCP servers</dt>
        <dd className="m-0">{servers}</dd>
      </dl>
    </details>
  )
}

function UserTurn({
  item,
  index
}: {
  item: Extract<Item, { kind: 'user' }>
  index: number
}): React.JSX.Element {
  return (
    <div
      data-user-turn={index}
      className="turn-user max-w-[62ch] self-end whitespace-pre-wrap rounded-[10px] bg-track px-3.5 py-2.5 text-[15px] leading-[1.55] [overflow-wrap:anywhere]"
    >
      {item.note && (
        <div
          className="turn-note mb-2 border-b border-hair pb-2 text-[13px] text-quiet"
          data-testid="task-note"
        >
          <span className="block text-[12px] font-semibold">Added for Claude</span>
          {item.note}
        </div>
      )}
      {item.images.length > 0 && (
        <div className="turn-images mb-2 flex flex-wrap gap-2">
          {item.images.map((src, index) => (
            <img
              key={index}
              src={src}
              alt={`Image ${index + 1} sent with this message`}
              className="max-h-40 rounded-md border border-hair"
            />
          ))}
        </div>
      )}
      {item.text}
      {item.pastImages > 0 && (
        <div className="text-[12.5px] text-quiet">
          {item.pastImages} {item.pastImages === 1 ? 'image' : 'images'} sent with this message
        </div>
      )}
    </div>
  )
}

/** The past messages. They do not change while a reply streams, so they are not drawn again. */
const Items = memo(function Items({
  items,
  cwd,
  threadId
}: {
  items: Item[]
  cwd: string
  threadId: string
}): React.JSX.Element {
  return (
    <>
      {items.map((item, index) => {
        switch (item.kind) {
          case 'user':
            return <UserTurn key={index} item={item} index={index} />
          case 'assistant':
            return (
              <Prose
                key={index}
                text={item.text}
                inlineCode={(code) => <FileLink cwd={cwd} text={code} />}
                codeBlockAction={(code, language) => {
                  // A mapping a thread wrote for the board: previewed before it is kept.
                  const mapping = /^json$/i.test(language ?? '')
                    ? looksLikeMapping(code)
                    : undefined
                  if (mapping)
                    return (
                      <button
                        type="button"
                        onClick={() =>
                          openWorkspaceDialog({ kind: 'preview', folder: cwd, mapping })
                        }
                        title="Shows what this mapping finds in the thread's folder"
                        data-testid="preview-mapping"
                        className="rounded-md border border-ink bg-card px-2 py-0.5 font-sans text-[11.5px] font-semibold text-ink shadow-card hover:bg-track"
                      >
                        Preview as a workspace
                      </button>
                    )
                  return SHELL.test(language ?? '') && code.trim() ? (
                    <button
                      type="button"
                      onClick={() => void sendToTerminal(code, cwd, threadId)}
                      title="Typed into this thread's terminal, not run: press Enter there"
                      data-testid="send-to-terminal"
                      className="rounded-md border border-hair bg-card px-2 py-0.5 font-sans text-[11.5px] text-quiet shadow-card hover:border-mark hover:text-ink"
                    >
                      Send to terminal
                    </button>
                  ) : undefined
                }}
              />
            )
          case 'tool':
            return <ToolRow key={index} item={item} cwd={cwd} />
          case 'session':
            return <SessionRow key={index} facts={item.facts} />
          case 'note':
            return (
              <p
                key={index}
                className={`note m-0 text-[13px] ${item.tone === 'error' ? 'text-err' : 'text-quiet'}`}
              >
                {item.text}
              </p>
            )
        }
      })}
    </>
  )
})

/** The reply being written. The only part that changes with each streamed word. */
function Streaming({ id }: { id: string }): React.JSX.Element | null {
  const text = useApp((s) => s.threads.find((t) => t.id === id)?.streaming ?? '')
  return text ? <Prose text={text} /> : null
}

/** What a thread kept from an earlier run shows before it is open. */
function Asleep({ id }: { id: string }): React.JSX.Element {
  const t = useApp(
    useShallow((s) => {
      const thread = s.threads.find((x) => x.id === id)
      return {
        state: thread?.state,
        changedOutside: thread?.changedOutside,
        error: s.openErrors[id]
      }
    })
  )
  const now = useApp((s) => s.now)
  const box = 'asleep flex max-w-[56ch] flex-col items-start gap-3 text-[14px]'
  if (t.error) {
    return (
      <div className={box} data-testid="asleep">
        <p className="m-0 text-err">This thread could not be opened: {t.error}</p>
        <button
          type="button"
          className={buttonClass()}
          onClick={() => void wakeThread(id, t.state === 'interrupted')}
        >
          Try again
        </button>
      </div>
    )
  }
  if (t.changedOutside !== undefined) {
    return (
      <div className={box} data-testid="asleep">
        <p className="m-0" data-testid="changed-outside">
          This session changed {changedAgo(t.changedOutside, now)} in VS Code or a terminal, and may
          still be open there. Used in two places at once, a session can mix its messages. Close it
          there first.
        </p>
        <button
          type="button"
          className={buttonClass('primary')}
          onClick={() => void wakeThread(id, t.state === 'interrupted', true)}
          data-testid="open-anyway"
        >
          Open it here
        </button>
      </div>
    )
  }
  if (t.state === 'interrupted') {
    return (
      <div className={box} data-testid="asleep">
        <p className="m-0">
          AmorIDE was closed while this thread was working. Resume opens it with its messages.
          Nothing is sent to Claude until you write.
        </p>
        <button
          type="button"
          className={buttonClass('primary')}
          onClick={() => void wakeThread(id, true)}
          data-testid="resume"
        >
          Resume
        </button>
      </div>
    )
  }
  return (
    <div className={box} data-testid="asleep">
      <p className="m-0 text-quiet">Opening this thread.</p>
    </div>
  )
}

/** The messages of a thread, and what it is doing right now. */
export function Conversation({ id }: { id: string }): React.JSX.Element {
  const t = useApp(
    useShallow((s) => {
      const thread = s.threads.find((x) => x.id === id)!
      return {
        items: thread.items,
        cwd: thread.cwd,
        loaded: thread.loaded,
        earlier: thread.earlier,
        state: thread.state,
        streaming: thread.streaming !== '',
        approvals: thread.approvals.length,
        alongside: runningTasks(thread).length
      }
    })
  )
  const ref = useRef<HTMLDivElement>(null)
  const columnRef = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const heightBefore = useRef<number | undefined>(undefined)
  const lastKind = t.items.at(-1)?.kind

  // After my own message, follow the conversation again.
  useEffect(() => {
    if (lastKind !== 'user') return
    stick.current = true
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [lastKind, t.items.length])

  // Follow new output while the reader is at the bottom. Watching the size of
  // the content catches a streamed word without re-rendering this component.
  useEffect(() => {
    const el = ref.current
    const column = columnRef.current
    if (!el || !column) return
    const follow = (): void => {
      if (stick.current && heightBefore.current === undefined) el.scrollTop = el.scrollHeight
    }
    follow()
    const observer = new ResizeObserver(follow)
    observer.observe(column)
    return () => observer.disconnect()
  }, [])

  // Messages put above the others push them down: the view moves by as much.
  useLayoutEffect(() => {
    const el = ref.current
    const before = heightBefore.current
    if (!el || before === undefined) return
    heightBefore.current = undefined
    el.scrollTop += el.scrollHeight - before
  }, [t.earlier])

  // The message of mine the reader is under, once it scrolled out at the top.
  const [pinned, setPinned] = useState<number>()
  const findPinned = (): void => {
    const el = ref.current
    if (!el) return
    const top = el.getBoundingClientRect().top
    let found: number | undefined
    for (const turn of el.querySelectorAll<HTMLElement>('[data-user-turn]')) {
      if (turn.getBoundingClientRect().top >= top) break
      found = turn.getBoundingClientRect().bottom <= top ? Number(turn.dataset.userTurn) : undefined
    }
    setPinned(found)
  }
  // Messages put above the others change the numbers: look again.
  useEffect(findPinned, [t.items])
  const pinnedItem = pinned === undefined ? undefined : t.items[pinned]
  const pinnedText = pinnedItem?.kind === 'user' ? pinnedItem.text : undefined
  const pinRef = useRef<HTMLButtonElement>(null)
  // What sticks in the messages (a code block's buttons) sticks below the pinned message.
  useLayoutEffect(() => {
    ref.current?.style.setProperty('--sticky-top', `${pinRef.current?.offsetHeight ?? 0}px`)
  }, [pinnedText])

  const showEarlier = async (): Promise<void> => {
    const history = await earlierHistory(id, t.earlier)
    if (!history) return
    heightBefore.current = ref.current?.scrollHeight
    useApp.getState().dispatch({ type: 'earlier', id, history })
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {pinnedText !== undefined && (
        <button
          ref={pinRef}
          type="button"
          onClick={() =>
            ref.current
              ?.querySelector(`[data-user-turn="${pinned}"]`)
              ?.scrollIntoView({ block: 'start' })
          }
          title="Scrolls back to this message"
          data-testid="pinned-prompt"
          className="absolute inset-x-0 top-0 z-[2] border-b border-hair bg-card/95 px-7 py-2 text-left shadow-card backdrop-blur-sm hover:bg-track"
        >
          <span className="mx-auto block max-w-[780px]">
            <span className="block text-[11.5px] font-semibold text-quiet">You wrote</span>
            <span className="line-clamp-2 whitespace-pre-wrap text-[13.5px] leading-[1.45] text-ink [overflow-wrap:anywhere]">
              {pinnedText}
            </span>
          </span>
        </button>
      )}
      <div
        ref={ref}
        onScroll={() => {
          const el = ref.current
          if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
          findPinned()
        }}
        data-testid="messages"
        className="min-h-0 flex-1 overflow-y-auto px-7 pb-2 pt-5"
      >
        <div ref={columnRef} className="column mx-auto flex max-w-[780px] flex-col gap-3.5">
          {!t.loaded && <Asleep id={id} />}
          {t.loaded && t.earlier > 0 && (
            <button
              type="button"
              onClick={() => void showEarlier()}
              data-testid="show-earlier"
              className={`${buttonClass('secondary', 'sm')} self-start`}
            >
              Show earlier messages ({t.earlier} more)
            </button>
          )}
          {t.loaded && t.items.length === 0 && !t.streaming && (
            <p className="m-0 text-quiet">Write the first message below.</p>
          )}
          <Items items={t.items} cwd={t.cwd} threadId={id} />
          <Streaming id={id} />
          {t.state === 'running' && !t.streaming && t.approvals === 0 && (
            <p className="working m-0 flex items-center gap-2 text-[14px] text-quiet">
              <span aria-hidden="true" className="anim-pulse size-2 rounded-full bg-ink" />
              Claude is working
            </p>
          )}
          {t.state === 'background' && (
            <p className="working m-0 flex items-center gap-2 text-[14px] text-quiet">
              <span aria-hidden="true" className="anim-pulse size-2 rounded-full bg-ink" />
              Waiting for {t.alongside} to finish alongside. The thread continues by itself.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
