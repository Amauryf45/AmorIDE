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
npm run check        # lint, typecheck, logic tests. No Claude call.
npx electron-vite build && node scripts/ui-check-slash.mjs <empty folder> <screenshot folder>   # window check, no Claude call
```

`scripts/ui-check.mjs`, `scripts/ui-check-extras.mjs` and `scripts/probe.mjs` make real Claude calls on the machine's login. Run them only when the change touches what they cover, and say how many calls were made.

A shell started by VS Code sets `ELECTRON_RUN_AS_NODE`, which breaks Electron. The scripts remove it; by hand, prefix with `env -u ELECTRON_RUN_AS_NODE`.

## Rules that do not bend

- **No credentials.** The app never reads, stores, logs or asks for a credential, key or token. Login stays with Claude Code.
- **No work content.** No task, ticket, client or employer detail in this repo. Fixtures and examples are invented.
- **The UI is untrusted.** Claude output and Markdown files are shown in the renderer, so it stays sandboxed (`sandbox: true`, `contextIsolation: true`, no Node access). Anything with power lives in `src/main/`. The UI reaches it only through the functions listed in `AmorApi` (`src/shared/types.ts`), and the main process checks the sender of every message and does not trust what the UI sends.
- **No navigation, no remote content.** The window never navigates and never opens a window. Web links open in the browser, `https` only. The content security policy in `src/renderer/index.html` stays strict.
- **The SDK version is pinned exactly.** An upgrade is its own task, checked against the M0 question list in `docs/m0-findings.md`.
- **Half-working features are hidden.** A feature that does not work fully is disabled, and every backend error is shown with a way to retry.

## Layout

- `src/main/` runs with full access: the thread backend (`threads.ts`), windows and IPC (`index.ts`).
- `src/preload/` is the bridge.
- `src/renderer/src/` is the UI. `model.ts` holds what the window knows about a thread and how events change it: pure functions, tested in `model.test.ts`.
- `src/shared/types.ts` holds the plain-data types that cross between them.
- `scripts/` holds checks that drive the real window, and SDK probes.

## Writing

- UI text and docs: plain words, short sentences, sentence case, no all-caps labels. Name things by what the user sees.
- Comments say why, not what.
- Design tokens (colours, fonts) are at the top of `src/renderer/src/assets/main.css`. The state rail on thread rows and task cards is the one loud element; keep the rest quiet.
