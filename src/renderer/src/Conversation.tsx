import type { Ref } from 'react'
import { runningTasks, toolSummary, type Item, type SessionFacts, type ThreadView } from './model'
import { Prose } from './Prose'
import { changedAgo } from './sessions-model'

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
      {item.note && (
        <div className="turn-note" data-testid="task-note">
          <span className="turn-note-label">Added for Claude</span>
          {item.note}
        </div>
      )}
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

/** What a thread kept from an earlier run shows before it is open. */
function Asleep({
  thread,
  now,
  openError,
  onOpen
}: {
  thread: ThreadView
  now: number
  openError?: string
  onOpen: (anyway: boolean) => void
}): React.JSX.Element {
  if (openError) {
    return (
      <div className="asleep" data-testid="asleep">
        <p className="note error">This thread could not be opened: {openError}</p>
        <button type="button" onClick={() => onOpen(false)}>
          Try again
        </button>
      </div>
    )
  }
  if (thread.changedOutside !== undefined) {
    return (
      <div className="asleep" data-testid="asleep">
        <p data-testid="changed-outside">
          This session changed {changedAgo(thread.changedOutside, now)} in VS Code or a terminal,
          and may still be open there. Used in two places at once, a session can mix its messages.
          Close it there first.
        </p>
        <button
          type="button"
          className="primary"
          onClick={() => onOpen(true)}
          data-testid="open-anyway"
        >
          Open it here
        </button>
      </div>
    )
  }
  if (thread.state === 'interrupted') {
    return (
      <div className="asleep" data-testid="asleep">
        <p>
          AmorIDE was closed while this thread was working. Resume opens it with its messages.
          Nothing is sent to Claude until you write.
        </p>
        <button
          type="button"
          className="primary"
          onClick={() => onOpen(false)}
          data-testid="resume"
        >
          Resume
        </button>
      </div>
    )
  }
  return (
    <div className="asleep" data-testid="asleep">
      <p className="quiet">Opening this thread.</p>
    </div>
  )
}

interface ConversationProps {
  thread: ThreadView
  now: number
  /** Why the thread could not be opened, when it could not. */
  openError?: string
  /** Opens a thread kept from an earlier run. `anyway`: its session changed outside, open it all the same. */
  onOpen: (anyway: boolean) => void
  onEarlier: () => void
  streamRef: Ref<HTMLDivElement>
  onScroll: () => void
}

/** The messages of a thread, and what it is doing right now. */
export function Conversation({
  thread,
  now,
  openError,
  onOpen,
  onEarlier,
  streamRef,
  onScroll
}: ConversationProps): React.JSX.Element {
  return (
    <div className="stream" ref={streamRef} onScroll={onScroll} data-testid="messages">
      <div className="column">
        {!thread.loaded && (
          <Asleep thread={thread} now={now} openError={openError} onOpen={onOpen} />
        )}
        {thread.loaded && thread.earlier > 0 && (
          <button type="button" className="earlier" onClick={onEarlier} data-testid="show-earlier">
            Show earlier messages ({thread.earlier} more)
          </button>
        )}
        {thread.loaded && thread.items.length === 0 && !thread.streaming && (
          <p className="quiet">Write the first message below.</p>
        )}
        {thread.items.map((item, index) => {
          switch (item.kind) {
            case 'user':
              return <UserTurn key={index} item={item} />
            case 'assistant':
              return <Prose key={index} text={item.text} />
            case 'tool':
              return <ToolRow key={index} item={item} cwd={thread.cwd} />
            case 'session':
              return <SessionRow key={index} facts={item.facts} />
            case 'note':
              return (
                <p key={index} className={item.tone === 'error' ? 'note error' : 'note'}>
                  {item.text}
                </p>
              )
          }
        })}
        {thread.streaming && <Prose text={thread.streaming} />}
        {thread.state === 'running' && !thread.streaming && (
          <p className="working">
            <span className="pulse" aria-hidden="true" />
            Claude is working
          </p>
        )}
        {thread.state === 'background' && (
          <p className="working">
            <span className="pulse" aria-hidden="true" />
            Waiting for {runningTasks(thread).length} to finish alongside. The thread continues by
            itself.
          </p>
        )}
      </div>
    </div>
  )
}
