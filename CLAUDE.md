# AmorIDE

A personal desktop IDE built around Claude threads: threads with live state, a task board, terminals, file navigation. Electron, React, TypeScript. macOS first.

Read before working: [docs/plan.md](docs/plan.md) (milestones and method), [docs/spec.md](docs/spec.md) (jobs and acceptance criteria), and the task file under [docs/subtasks/](docs/subtasks/) for the task at hand.

## How to work here

- One task from `docs/subtasks/` at a time. Show the diff and stop for review before the next one.
- Never commit or push without being asked. No AI co-author line in commits.
- Keep the task file current: set `status` in its frontmatter (todo, in-progress, in-review, done, dropped) and update "Where it stands".
- A decision that changes the spec or the plan goes in [docs/decisions.md](docs/decisions.md), append-only.
- Say what was checked and what was not. A check that drove the real window is worth more than a claim.

## Checks

```bash
npm run check        # lint, typecheck, logic tests, then window tests on the fake backend. No Claude call.
npm test             # logic tests only (fast)
npm run test:app     # builds, then drives the real window on the fake backend
```

A new behaviour of the window gets a test in `tests/app/`, with a scenario in the fake backend (`src/main/backend/fake.ts`) when it needs one. Tests never call Claude.

`scripts/ui-check.mjs`, `scripts/ui-check-extras.mjs` and `scripts/probe.mjs` make real Claude calls on the machine's login. `scripts/ui-check-restart.mjs` does the same for a restart in the middle of a turn, and `scripts/ui-check-parity.mjs` for a question from Claude and a plan. They show that Claude Code still behaves as the fake assumes. Run them at a milestone exit, for an SDK upgrade, or when a change touches `src/main/backend/sdk.ts`, and say how many calls were made. `scripts/ui-check-slash.mjs` starts Claude Code but sends nothing.

The window tests keep their window off the screen (`AMORIDE_HIDE_WINDOW=1`), so they do not take the focus and nothing on screen can disturb them. The scripts on real Claude show their window.

Tests and scripts never touch the real thread list: `AMORIDE_USER_DATA=<folder>` moves everything the app keeps, and the fake backend keeps its list in memory unless that is set.

A shell started by VS Code sets `ELECTRON_RUN_AS_NODE`, which breaks Electron. The scripts remove it; by hand, prefix with `env -u ELECTRON_RUN_AS_NODE`.

## Rules that do not bend

- **No credentials.** The app never reads, stores, logs or asks for a credential, key or token. Login stays with Claude Code.
- **No work content.** No task, ticket, client or employer detail in this repo. Fixtures and examples are invented.
- **The UI is untrusted.** Claude output and Markdown files are shown in the renderer, so it stays sandboxed (`sandbox: true`, `contextIsolation: true`, no Node access). Anything with power lives in `src/main/`. The UI reaches it only through the functions listed in `AmorApi` (`src/shared/types.ts`), and the main process checks the sender of every message and does not trust what the UI sends.
- **No navigation, no remote content.** The window never navigates and never opens a window. Web links open in the browser, `https` only. The content security policy in `src/renderer/index.html` stays strict.
- **The SDK version is pinned exactly.** An upgrade is its own task, checked against the M0 question list in `docs/m0-findings.md`.
- **Half-working features are hidden.** A feature that does not work fully is disabled, and every backend error is shown with a way to retry.

## Layout

- `src/main/` runs with full access: windows and IPC (`index.ts`), checks on what the window sends (`validate.ts`), what is kept between runs (`store.ts`: pointers only, never message text), threads as a list that survives a restart (`thread-service.ts`), the task reader (`tasks/`: read-only, and a broken file becomes a problem on the task, never an error; `tasks/mapping.ts` reads a repo through a mapping and checks and previews one), the task board's folder and its watch (`task-service.ts`), the files of the workspace's folders (`files.ts`: read only, and only inside those folders, checked on the real path), the terminals (`terminals.ts`, node-pty), and the thread backends in `backend/` (`types.ts` is the interface, `sdk.ts` runs Claude Code, `fake.ts` replays scripts for tests, `state.ts` works out each thread's state from what a backend reports). A backend never sets a state itself.
- `src/preload/` is the bridge.
- `src/renderer/src/` is the UI, in React with Tailwind v4, Radix primitives and a Zustand store. `store.ts` holds what the window knows; each part reads only its own slice with a selector, so a streamed word re-renders the message being written and nothing else. `actions.ts` holds what the window does (store changes and calls to the main process); components call it directly. `model.ts` holds how events change a thread: pure functions, tested in `model.test.ts`; the store calls its reducer, which keeps the objects it does not touch. Screens: `TopBar`, `Dashboard` (task columns) with `TaskView` (a task opened), `Dock` (threads on the right, filtered by the task or step selected), `ThreadWindow` (a thread as a dialog: `ThreadHeader`, `Conversation`, `Approvals`, `Composer`, `TaskPanel`), `NewThreadDialog`, `Palette` (⌘K, with cmdk), `Sessions`. `WorkspaceDialog` (new workspace, rename, how tasks are read, put away, mapping preview, with `workspace-actions.ts` and the mapping thread's request in `mapping-guide.ts`); each workspace's layout is saved and restored by `layout.ts`. Shortcuts are in `shortcuts.ts`; task colours in `colors.ts`; shared class names in `styles.ts`, small components in `ui.tsx`.
- `src/shared/types.ts` holds the plain-data types that cross between them.
- Every thread and every task board belongs to one workspace. The store is the only place that knows the workspaces; a change to its tables is a new entry at the end of `MIGRATIONS` in `store.ts`, never an edit of an old one.
- `tests/app/` holds the window tests on the fake backend.
- `tests/fixtures/` holds made-up task folders. Nothing there comes from real work, and some files are broken on purpose.
- `scripts/` holds checks against real Claude, and SDK probes.

## Writing

- UI text and docs: plain words, short sentences, sentence case, no all-caps labels. Name things by what the user sees.
- Comments say why, not what.
- Design tokens (colours, fonts, shadows) are at the top of `src/renderer/src/assets/app.css`, for light and for dark, and reach the components as Tailwind names (`bg-card`, `text-quiet`, `border-hair`). White ground, black type, thin lines, small corners, one strong colour per task. Amber means "needs you" and is the one loud colour: never give it to anything else. A state is never shown by colour alone: each has a shape and a word.
- Esc closes what is in front (the thread window, the form, the task view); an element that has its own use for Esc says so with `data-keeps-escape="true"`.
