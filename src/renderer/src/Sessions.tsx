import { useState } from 'react'
import { addSession, hideSessions, showSessions, unhideSessions, readUnsorted } from './actions'
import { ago } from './model'
import { GROUP_PREVIEW, groupSessions, shortFolder } from './sessions-model'
import { useApp } from './store'
import { BackIcon, Kbd, RetryButton } from './ui'
import { buttonClass } from './styles'

/**
 * The sessions made in VS Code or a terminal that are in no workspace yet,
 * by folder. Each one is added to a workspace or hidden, once.
 */
export function Sessions(): React.JSX.Element {
  const unsorted = useApp((s) => s.unsorted)
  const error = useApp((s) => s.unsortedError)
  const workspaces = useApp((s) => s.workspaces)
  const workspaceId = useApp((s) => s.workspaceId)
  const home = useApp((s) => s.home)
  const now = useApp((s) => s.now)
  // The folders whose sessions are all shown, not only the most recent ones.
  const [expanded, setExpanded] = useState<string[]>([])
  const groups = groupSessions(unsorted?.sessions ?? [])
  const count = unsorted?.sessions.length ?? 0
  // The workspace in front first: it is the likely answer.
  const targets = [...workspaces].sort(
    (a, b) => Number(b.id === workspaceId) - Number(a.id === workspaceId)
  )

  return (
    <main data-testid="sessions" className="relative min-w-0 flex-1">
      <div className="absolute inset-0 flex flex-col gap-6 overflow-auto px-10 py-7">
        <div className="flex flex-col gap-3">
          <button
            type="button"
            onClick={() => showSessions(false)}
            data-testid="sessions-back"
            className={`${buttonClass('secondary', 'sm')} self-start`}
          >
            <BackIcon />
            Dashboard
            <Kbd>esc</Kbd>
          </button>
          <h1 className="m-0 text-[40px] font-semibold leading-none tracking-[-0.045em]">
            Unsorted sessions
          </h1>
          <p className="m-0 max-w-[70ch] text-[14px] text-quiet">
            Started in VS Code or a terminal. Add one to a workspace to continue it here. Adding
            sends nothing to Claude.
          </p>
        </div>

        {error && (
          <p className="m-0 text-err">
            The sessions could not be listed: {error}
            <RetryButton onRetry={() => void readUnsorted()} />
          </p>
        )}
        {!error && unsorted === undefined && (
          <p className="m-0 text-quiet">Reading the sessions.</p>
        )}
        {unsorted !== undefined && count === 0 && (
          <p className="m-0 text-quiet" data-testid="sessions-empty">
            Nothing to sort. A session started in VS Code or a terminal shows up here.
          </p>
        )}

        {groups.map((group) => {
          const all = expanded.includes(group.folder)
          const shown = all ? group.sessions : group.sessions.slice(0, GROUP_PREVIEW)
          const more = group.sessions.length - shown.length
          return (
            <section
              key={group.folder}
              data-testid="session-group"
              className="flex max-w-[1000px] flex-col gap-1.5"
            >
              <header className="flex items-baseline gap-3 border-b border-hair pb-2">
                <h2 className="m-0 truncate font-mono text-[13px] font-medium" title={group.folder}>
                  {shortFolder(group.folder, home)}
                </h2>
                <span className="flex-1 whitespace-nowrap text-[12.5px] text-quiet">
                  {group.sessions.length} {group.sessions.length === 1 ? 'session' : 'sessions'}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void hideSessions(group.sessions.map((session) => session.sessionId))
                  }
                  data-testid="group-hide"
                  className={buttonClass('secondary', 'sm')}
                >
                  {group.sessions.length === 1 ? 'Hide it' : `Hide all ${group.sessions.length}`}
                </button>
              </header>
              <ul className="m-0 flex list-none flex-col p-0">
                {shown.map((session) => (
                  <li
                    key={session.sessionId}
                    data-testid="unsorted-session"
                    className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 border-b border-hair py-2 last:border-0"
                  >
                    <span
                      className="thread-title truncate text-[14px] font-medium"
                      title={session.title}
                    >
                      {session.title}
                    </span>
                    <span
                      className="whitespace-nowrap text-[12.5px] text-quiet"
                      title={new Date(session.lastModified).toLocaleString()}
                    >
                      {ago(session.lastModified, now)}
                    </span>
                    <span className="flex gap-1.5">
                      {targets.map((workspace) => (
                        <button
                          key={workspace.id}
                          type="button"
                          onClick={() => void addSession(session, workspace.id)}
                          data-testid="session-add"
                          data-workspace={workspace.id}
                          className={buttonClass('secondary', 'sm')}
                        >
                          Add to {workspace.name}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => void hideSessions([session.sessionId])}
                        data-testid="session-hide"
                        className={buttonClass('ghost', 'sm')}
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
                  onClick={() =>
                    setExpanded((current) =>
                      all
                        ? current.filter((folder) => folder !== group.folder)
                        : [...current, group.folder]
                    )
                  }
                  data-testid="session-more"
                  className={`${buttonClass('ghost', 'sm')} self-start`}
                >
                  {all ? 'Show the most recent only' : `Show ${more} older`}
                </button>
              )}
            </section>
          )
        })}

        {unsorted !== undefined && unsorted.hidden > 0 && (
          <p className="m-0 text-[13px] text-quiet" data-testid="sessions-hidden">
            {unsorted.hidden} hidden.{' '}
            <button
              type="button"
              onClick={() => void unhideSessions()}
              data-testid="sessions-unhide"
              className="underline"
            >
              Bring them back
            </button>
          </p>
        )}
      </div>
    </main>
  )
}
