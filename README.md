# AmorIDE

A personal desktop IDE built around Claude threads: threads with live state, a task board, terminals, file navigation.

**Status:** M1 (threads and task board) and M2 (files and terminals) done, exit days on 2026-12-15; M3 (workspaces and mapping) built on 2026-12-16, in review. The M0 spike answered the feasibility questions; its findings are in [docs/m0-findings.md](docs/m0-findings.md). The plan is in [docs/plan.md](docs/plan.md), with one file per task under [docs/subtasks/](docs/subtasks/).

## Run

```bash
npm install
npm run dev
```

## Use it every day

```bash
npm run install:app   # quit the installed app first
```

Builds AmorIDE and puts it in `~/Applications`, signed ad hoc for this Mac. It only changes when this is run again, so work in progress never breaks it. It shares its data (threads, tasks folders, colours) with `npm run dev`, and only one of the two runs at a time: opening the second brings the first to the front. After a change that adds a store migration, run `install:app` again before opening the installed app: an older app refuses a store a newer one has changed.

Threads run through the Claude Agent SDK, which starts Claude Code as a subprocess. Login is handled by Claude Code itself (run `claude` once and log in). The app never reads or stores credentials.

## Layout

- `src/main/` runs with full access: windows and IPC (`index.ts`) and the thread backends (`backend/`: the Claude Agent SDK one, and a fake that replays scripts for tests).
- `src/preload/` is the bridge: the only functions the UI can call.
- `src/renderer/` is the UI. It is sandboxed and has no Node access. `model.ts` holds what the window knows about each thread and how events change it; `TaskPanel.tsx` shows subagents and background commands; `SlashMenu.tsx` is the list that opens when a message starts with `/`.
- `src/shared/` holds the types that cross between them.

The window (redesigned 2026-12-14): the task dashboard in the centre, one column of step blocks per task; a task opens on its own sheet; the threads are in a dock on the right that follows the task or step selected; a thread opens as a floating window. In `src/renderer/src/`, `store.ts` (Zustand) holds what the window knows and `actions.ts` what it does; the screens are `Dashboard.tsx`, `TaskView.tsx`, `Dock.tsx`, `ThreadWindow.tsx`, `NewThreadDialog.tsx`, `Palette.tsx` and `Sessions.tsx`. Styles are Tailwind v4 with the tokens in `assets/app.css`.

Files (M2): "Files" in the top bar shows one folder of the workspace (its threads' folders, its tasks folder, or one added with "Add…") as a tree, with a search across it (match case, whole word and regex toggles, and files to include and exclude behind "⋯", as in VS Code); files open as tabs in a read-only viewer (CodeMirror), Markdown rendered by default. Paths Claude mentions open there; `@` in the message box offers the folder's files. Main side: `src/main/files.ts`.

Terminals (M2): "Terminal" or ⌃` shows the terminals of the workspace, each my login shell (`src/main/terminals.ts`, node-pty and xterm.js). Each thread can also have its own terminals, as tabs at the bottom of its window ("Terminal" in its header, or ⌃` while it is open), started in its folder. "Send to terminal" on a shell block of a reply types it into the thread's terminal in front without running it, after asking for any `<PLACEHOLDER>` values, which are kept nowhere; the thread stays open. Removing a thread ends its terminals.

Workspaces (M3): "+" at the end of the switcher makes a workspace on a folder. Its tasks are read as task folders (the second brain's format), as projects with a README (a free-text Status line, shown as written), or through a mapping a Claude thread writes for the repo ("Ask Claude to map it", then "Preview as a workspace" on its answer). The preview shows what would be on the board before anything is kept; the mapping is kept by the app, never in the repo ([docs/mapping.md](docs/mapping.md)). The ⋯ menu renames the workspace in front, changes how it reads its tasks, or puts it away (its threads stay kept). Each workspace's files and terminal folders come back after a restart. Every error has "Try again".

Threads: each thread opens in a wide window over the board. Next to Permissions, a Model menu lists the models Claude Code offers; a choice applies from the next turn and is kept for the thread. The task and step under its name open that task, at that step.

Shortcuts: ⌘K palette, ⌘1 to ⌘9 workspaces, ⌘N new thread, ⌘J next thread that needs you, ⌘. stop the turn, ⌘↵ allow and ⌘⌫ deny (while the message box is empty), ⌃` the open thread's terminal, else the terminals panel, ⌘F search in the open file, Esc closes what is in front.

## Checks without Claude

```bash
npm run check      # lint, typecheck, logic tests, then window tests
npm run test:app   # only the window tests: Playwright drives the real window on a fake thread backend
```

To click around the fake yourself: `AMORIDE_BACKEND=fake npm run dev`, then send `scenario: subagents`, `scenario: approval`, `scenario: question`, `scenario: plan`, `scenario: long`, `scenario: slow subagent` or `scenario: failure`.

## Smoke check

Sends one prompt through the real UI path, prints what the UI received, and quits:

```bash
npx electron-vite build
AMORIDE_SMOKE=1 AMORIDE_SMOKE_CWD=/some/empty/folder npx electron .
```

If it fails with `Cannot read properties of undefined (reading 'whenReady')`, the shell has `ELECTRON_RUN_AS_NODE` set (shells started by VS Code extensions do). Prefix the command with `env -u ELECTRON_RUN_AS_NODE`.

## UI check

Drives the real window like a person would: starts a thread, waits for the approval card and clicks Allow, checks that the header and the message box stay on screen on a long thread, clicks Stop, then closes the thread and brings its session back from the past sessions. It saves screenshots and makes three small Claude calls.

```bash
npx electron-vite build
node scripts/ui-check.mjs /some/empty/folder /folder/for/screenshots
```

The check leaves out your own Claude Code settings (`AMORIDE_SETTING_SOURCES=project,local`). With them, an allow rule such as `Write` approves the tool call before the card is ever asked, and the check would wait forever.

A second check covers a skill typed as text, a pasted image, and subagents with a background command:

```bash
node scripts/ui-check-extras.mjs /some/empty/folder /folder/for/screenshots
```

A third check covers the `/` menu (list, filter, keys, click). It sends nothing, so it makes no Claude call:

```bash
node scripts/ui-check-slash.mjs /some/empty/folder /folder/for/screenshots
```

A fourth check closes the app in the middle of a turn, restarts it, and resumes the interrupted thread (two Claude calls):

```bash
node scripts/ui-check-restart.mjs /some/empty/folder /folder/for/screenshots
```

A fifth check covers a question from Claude and a plan proposed in plan mode (about four Claude calls):

```bash
node scripts/ui-check-parity.mjs /some/empty/folder /folder/for/screenshots
```

## What the app keeps

The thread list, the tasks folder, the links from threads to tasks and steps, and the colour of each task are kept in `amoride.db`, in the app's data folder (`~/Library/Application Support/amoride/`, shared by the installed app and `npm run dev`). It holds each thread's name, folder, Claude Code session id, last state, permission mode, whether an answer is still unread, and the task I was asked about telling Claude; the folders added to a workspace's files; the starting mode for new threads; each workspace's name, how it reads its tasks (a mapping, when it has one) and whether it was put away; and each workspace's layout: the folder shown in its files view, its open tabs and folders, and the folder each terminal was in. Terminals themselves end with the app and start again in those folders; nothing typed in them or shown by them is kept. For past sessions it holds ids and times only: which ones were hidden from the unsorted list, and when the app last used each. It never holds message text: the conversation stays in Claude Code's own session files. Closing the window quits the app; the list comes back at the next start.

## Probes

Small experiments against the SDK, without the UI. Each prints JSON and makes real Claude calls.

```bash
node scripts/probe.mjs settings /a/project/folder   # what a session loads there
node scripts/probe.mjs parity /some/empty/folder    # questions, plan mode, slash commands
node scripts/probe.mjs resume /a/project/folder     # resumes a copy of a session, then deletes the copy
node scripts/probe.mjs load /some/empty/folder 8    # eight threads at once, with memory
node scripts/probe.mjs tasks /some/empty/folder     # what the SDK says about subagents and background commands
node scripts/probe.mjs skill /some/empty/folder     # a skill typed as /name
node scripts/probe.mjs image /some/empty/folder     # an image inside a message
node scripts/probe.mjs commands /a/project/folder   # the list behind the "/" menu (no Claude call)
```

## Package

Builds an unsigned `dist/mac-arm64/AmorIDE.app` for this machine:

```bash
npx electron-vite build
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac --dir
```
