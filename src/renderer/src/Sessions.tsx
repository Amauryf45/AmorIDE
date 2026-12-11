import { useState } from 'react'
import type { SessionSummary, UnsortedSessions, Workspace } from '../../shared/types'
import { ago } from './model'
import { GROUP_PREVIEW, groupSessions, shortFolder } from './sessions-model'

interface SessionsProps {
  /** Undefined while the list is being read. */
  unsorted: UnsortedSessions | undefined
  /** Why the list could not be read. */
  error?: string
  workspaces: Workspace[]
  /** The workspace in front: its button comes first. */
  workspaceId: string
  home: string
  now: number
  onAdd: (session: SessionSummary, workspaceId: string) => void
  onHide: (sessionIds: string[]) => void
  onUnhide: () => void
}

/**
 * The sessions made in VS Code or a terminal that are in no workspace yet,
 * by folder. Each one is added to a workspace or hidden, once.
 */
export function Sessions({
  unsorted,
  error,
  workspaces,
  workspaceId,
  home,
  now,
  onAdd,
  onHide,
  onUnhide
}: SessionsProps): React.JSX.Element {
  // The folders whose sessions are all shown, not only the most recent ones.
  const [expanded, setExpanded] = useState<string[]>([])
  const groups = groupSessions(unsorted?.sessions ?? [])
  const count = unsorted?.sessions.length ?? 0
  // The workspace in front first: it is the likely answer.
  const targets = [...workspaces].sort(
    (a, b) => Number(b.id === workspaceId) - Number(a.id === workspaceId)
  )

  return (
    <section className="sessions" data-testid="sessions">
      <header className="pane-header">
        <div className="pane-title">
          <h1>Unsorted sessions</h1>
          <span className="quiet">
            Started in VS Code or a terminal. Add one to a workspace to continue it here. Adding
            sends nothing to Claude.
          </span>
        </div>
      </header>
      <div className="sessions-body">
        {error && <p className="note error">The sessions could not be listed: {error}</p>}
        {!error && unsorted === undefined && <p className="quiet">Reading the sessions.</p>}
        {unsorted !== undefined && count === 0 && (
          <p className="quiet" data-testid="sessions-empty">
            Nothing to sort. A session started in VS Code or a terminal shows up here.
          </p>
        )}
        {groups.map((group) => {
          const all = expanded.includes(group.folder)
          const shown = all ? group.sessions : group.sessions.slice(0, GROUP_PREVIEW)
          const more = group.sessions.length - shown.length
          return (
            <section key={group.folder} className="session-group" data-testid="session-group">
              <header className="session-group-head">
                <h2 className="mono" title={group.folder}>
                  {shortFolder(group.folder, home)}
                </h2>
                <span className="quiet">
                  {group.sessions.length} {group.sessions.length === 1 ? 'session' : 'sessions'}
                </span>
                <button
                  type="button"
                  onClick={() => onHide(group.sessions.map((session) => session.sessionId))}
                  data-testid="group-hide"
                >
                  {group.sessions.length === 1 ? 'Hide it' : `Hide all ${group.sessions.length}`}
                </button>
              </header>
              <ul className="session-list">
                {shown.map((session) => (
                  <li
                    key={session.sessionId}
                    className="session-item"
                    data-testid="unsorted-session"
                  >
                    <span className="thread-title" title={session.title}>
                      {session.title}
                    </span>
                    <span
                      className="quiet session-when"
                      title={new Date(session.lastModified).toLocaleString()}
                    >
                      {ago(session.lastModified, now)}
                    </span>
                    <span className="session-actions">
                      {targets.map((workspace) => (
                        <button
                          key={workspace.id}
                          type="button"
                          onClick={() => onAdd(session, workspace.id)}
                          data-testid="session-add"
                          data-workspace={workspace.id}
                        >
                          Add to {workspace.name}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => onHide([session.sessionId])}
                        data-testid="session-hide"
                      >
                        Hide
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
              {(more > 0 || all) && group.sessions.length > GROUP_PREVIEW && (
                <button
                  type="button"
                  className="session-more"
                  onClick={() =>
                    setExpanded((current) =>
                      all
                        ? current.filter((folder) => folder !== group.folder)
                        : [...current, group.folder]
                    )
                  }
                  data-testid="session-more"
                >
                  {all ? 'Show the most recent only' : `Show ${more} older`}
                </button>
              )}
            </section>
          )
        })}
        {unsorted !== undefined && unsorted.hidden > 0 && (
          <p className="quiet sessions-hidden" data-testid="sessions-hidden">
            {unsorted.hidden} hidden.{' '}
            <button type="button" onClick={onUnhide} data-testid="sessions-unhide">
              Bring them back
            </button>
          </p>
        )}
      </div>
    </section>
  )
}
