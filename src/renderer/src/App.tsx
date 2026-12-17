// The window: the top bar, the task dashboard in the centre (or the sessions
// to sort), the thread dock on the right, and what floats over them: a thread,
// the new-thread form and the palette.

import { useEffect } from 'react'
import { connect } from './actions'
import { Dashboard } from './Dashboard'
import { Dock } from './Dock'
import { FilesView } from './FilesView'
import { NewThreadDialog } from './NewThreadDialog'
import { Palette } from './Palette'
import { PlaceholderDialog } from './PlaceholderDialog'
import { TerminalPanel } from './TerminalPanel'
import { Sessions } from './Sessions'
import { useShortcuts } from './shortcuts'
import { frontOf, useApp } from './store'
import { ThreadWindow } from './ThreadWindow'
import { TicketLinkDialog } from './TicketLinkDialog'
import { TopBar } from './TopBar'
import { WorkspaceDialog } from './WorkspaceDialog'

function App(): React.JSX.Element {
  const view = useApp((s) => frontOf(s).view)
  useEffect(connect, [])
  useShortcuts()
  return (
    <div className="flex h-full flex-col bg-bg text-ink">
      <TopBar />
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1">
            {view === 'sessions' ? <Sessions /> : view === 'files' ? <FilesView /> : <Dashboard />}
          </div>
          <TerminalPanel />
        </div>
        <Dock />
      </div>
      <ThreadWindow />
      <NewThreadDialog />
      <Palette />
      <PlaceholderDialog />
      <TicketLinkDialog />
      <WorkspaceDialog />
    </div>
  )
}

export default App
