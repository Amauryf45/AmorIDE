---
id: ide
title: AmorIDE (personal IDE)
status: in-progress
updated: 2026-12-16
---

# Plan: AmorIDE

**Spec:** [spec.md](spec.md)
**Status of this plan:** confirmed by Amaury on 2026-12-08 (stack, chat parity split, M0 budget, name). Written in the second brain repo and moved here on 2026-12-09. M0 ran on 2026-12-08 and 2026-12-09. Seven of the nine questions pass and two are partly answered (the logged-out case was not seen, and the packaged app has no terminal yet), with no negative result; the detail is in [m0-findings.md](m0-findings.md). Checkpoint A: Go, decided by Amaury on 2026-12-09. M1 is done (exit day 2026-12-15). M2 passed its exit day on 2026-12-15 (Amaury). M3 was built whole on 2026-12-16 and waits for review; its exit is two weeks of daily use with VS Code closed. One file per task under [subtasks/](subtasks/). The `/` menu, planned for Checkpoint B, was built on 2026-12-09 at Amaury's request.

This file and the files under `subtasks/` follow the task contract of spec section 7 (frontmatter), so the IDE can later show its own plan.

## 1. How the plan is built, and on what evidence

| Choice in this plan                                                                         | Based on                                                                                              | Strength                                       |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Small tasks, each usable or testable on its own                                             | DORA research: small batches give faster feedback on defects and on whether the right thing was built | Supported                                      |
| M0 proves the riskiest part first; M1 is a thin path through every layer, kept as real code | Tracer bullet and walking skeleton practice                                                           | Practitioner guides, no controlled study found |
| No dates. Sizes (S, M, L) and exit criteria instead                                         | Planning fallacy is well established; evidence for software estimates specifically is weak            | Medium                                         |
| Only R1 is planned in detail. R2 and R3 are outlines                                        | Same reasoning: detail decays, so plan the near work only                                             | Practitioner                                   |
| Stack and architecture copied from apps that already ship this                              | Pylon, Craft Agents, ccplus (READMEs and package.json read on 2026-12-08, code not read)              | Direct observation, shallow                    |
| Security baseline                                                                           | Electron's official security checklist                                                                | Official docs                                  |
| Every acceptance criterion of the spec maps to a task and a test                            | Spec-driven guidance for coding agents                                                                | Vendor guidance                                |

Not found: evidence for timeboxed spikes, and any study of solo personal tools.

## 2. Stack

Confirmed 2026-12-08. "Seen in" names the reference apps that use the same piece.

| Piece       | Choice                                                 | Seen in                                                                   | Note                                                      |
| ----------- | ------------------------------------------------------ | ------------------------------------------------------------------------- | --------------------------------------------------------- |
| Shell       | Electron, TypeScript strict                            | Pylon, Craft Agents, ccplus                                               | Node is built in, which the terminal needs                |
| Build       | electron-vite, electron-builder                        | Pylon (both), Craft Agents (builder)                                      | electron-vite documents `asarUnpack` for native modules   |
| UI          | React, Tailwind, Zustand for state                     | Pylon                                                                     | Craft Agents uses Jotai; either works                     |
| Threads     | `@anthropic-ai/claude-agent-sdk`, exact version pinned | All three; Craft Agents pins exactly                                      | Run in the main process first, behind an interface        |
| IDE store   | SQLite                                                 | Pylon (`node:sqlite`), ccplus                                             | Workspaces, thread metadata, task links, layout, mappings |
| Terminal    | xterm.js with node-pty                                 | Earlier search (several Claude GUIs)                                      | Not confirmed in the three apps read today                |
| File viewer | CodeMirror 6, read-only                                | My choice, not from a reference                                           | Lighter than Monaco; has in-file search                   |
| Markdown    | A Markdown renderer with sanitized output              | My choice                                                                 | Rendered content is untrusted                             |
| Search      | ripgrep                                                | My choice                                                                 | Respects `.gitignore` out of the box                      |
| Tests       | Vitest for logic, Playwright for the app               | ccplus (Vitest); Playwright is my choice, not confirmed by today's search | See section 6                                             |

Package manager: npm, kept from M0 (Pylon and Craft Agents use Bun; nothing in M0 called for a change).

Not yet in the code on 2026-12-09: Tailwind and Zustand. The M0 window uses plain CSS and React's own reducer. Whether to bring them in is an open decision (section 10).

## 3. Architecture

Three parts, as in Pylon:

- **Main process:** owns everything with power. Thread backend, terminals, file access, search, task reader, IDE store.
- **Preload:** a small typed bridge. The UI can only call the functions listed there.
- **Renderer (UI):** sandboxed, no Node access. It displays Claude output and Markdown files, both treated as untrusted.

Seams that keep parts replaceable (each is an interface with one implementation in R1):

- **ThreadBackend:** start, resume, send, interrupt, answer an approval, list sessions, event stream. R1 implementation: Agent SDK. Fallback: real Claude CLI in a terminal plus hooks. Tests use a fake backend, so they never call Claude.
- **Thread state machine:** a pure function from backend events to one of: working, needs me, background work, idle, interrupted, error (spec T1). The SDK has no "idle" event, so it is computed.
- **TaskSource:** reads tasks through a mapping. R1 ships the contract mapping and the legacy bold-line reader. M3 adds Claude-written mappings.
- **Workspace:** a name, one or more root folders, a task mapping, and its own layout. Every thread, terminal and open file belongs to exactly one workspace from the first commit.

Design points that follow from the research:

- Each thread is its own Claude subprocess. Memory per thread is measured in M0.
- A thread has its own working folder. Work threads run in several repos, so the folder is per thread, not per workspace. [Extra folders per thread: to verify in M0.]
- Sessions are stored by Claude Code per working folder. Existing VS Code sessions all sit under the second brain's folder, so the IDE cannot know which are work and which are personal. They land in an "unsorted" list and Amaury assigns them once.
- A session must not be open in VS Code and in the IDE at the same time (the docs warn that messages can mix).
- The IDE never reads, stores or asks for credentials. Login stays with Claude Code.
- Packaged app: the SDK's Claude binary must sit outside the app archive, or the SDK must be pointed at an installed `claude`. One project hit exactly this failure. Tested in M0.
- Security baseline from Electron's checklist: context isolation on, sandbox on, a content security policy, no remote content, navigation and new windows blocked, the sender of every IPC message checked, external links opened only after a check.

## 4. Release 1 milestones

Sizes: S is one sitting, M is a few, L is many. They are guesses.

### M0: Spike

Goal: answer the questions that could change the spec. Code may be thrown away.

| #   | Question                                              | Pass when                                                                                                                                                     |
| --- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Does a thread stream into an Electron window?         | Text appears token by token                                                                                                                                   |
| Q2  | Do settings load as in VS Code?                       | In the second brain folder, the reply follows the rules (the `Amaury —` canary shows), a skill runs, and the connectors and MCP servers used today are listed |
| Q3  | Can I approve from my own card?                       | A tool call waits, the card shows tool and input, allow and deny both work                                                                                    |
| Q4  | Can I resume a VS Code thread?                        | Past sessions are listed and one resumes with full history                                                                                                    |
| Q5  | Is thread state reliable with 8 threads at once?      | States match reality; memory and idle CPU per thread are written down                                                                                         |
| Q6  | Does login work without the app touching credentials? | Threads run on the existing Claude Code login; the logged-out case is seen and written down                                                                   |
| Q7  | Does a packaged `.app` work?                          | A built app starts a thread and opens a terminal (native modules load)                                                                                        |
| Q8  | Does Stop work?                                       | A running thread interrupts in under 2 s                                                                                                                      |
| Q9  | Does a thread behave like Claude Code?                | Slash commands, skills, plan mode and Claude's own questions to me all come through as events I can render                                                    |

Budget: one week of side sessions (confirmed 2026-12-08). When it runs out, go to Checkpoint A with whatever is answered.

**Checkpoint A.** Three outcomes, all valid:

- Go: Q1 to Q9 pass. Start M1.
- Switch: the SDK fails on something essential. Use the CLI-in-terminal backend and re-check criteria T2, T5 and T6.
- Stop: neither backend gives reliable thread state. Keep the task contract and the rules; they are useful without the IDE.

### M1: Threads and task board

Goal: a real app in its own private repo that Amaury uses for threads and tasks, with VS Code still open beside it for files and terminals.

| #    | Task                                                                                            | Size | Criteria                                            |
| ---- | ----------------------------------------------------------------------------------------------- | ---- | --------------------------------------------------- |
| 1.1  | Repo scaffold: build, lint, tests, security baseline, a `CLAUDE.md` for the repo                | M    |                                                     |
| 1.2  | IDE store: workspaces, threads, task links, layout                                              | M    |                                                     |
| 1.3  | ThreadBackend interface, SDK implementation, fake backend for tests                             | L    |                                                     |
| 1.4  | Thread state machine, including "interrupted" after a restart                                   | M    | T1, T2, T6                                          |
| 1.5  | Chat view: streamed messages, tool calls, approval card, Stop                                   | L    | T2, T5                                              |
| 1.6  | Chat parity must-haves (section 5)                                                              | L    | P1 to P6                                            |
| 1.7  | Thread list; create with a task link; edit the link later; re-offer on new tasks                | M    | T1, T4                                              |
| 1.8  | Resume and import: list old sessions, "unsorted" list, assign to a workspace                    | M    | T3                                                  |
| 1.9  | Task reader: contract parser and legacy reader, tested on made-up fixtures                      | M    | K1                                                  |
| 1.10 | Task board: status, progress, expand to subtasks and rendered plan, jump to thread, live update | L    | K1, K2, K3, K4                                      |
| 1.11 | Two workspaces (work, personal) with a simple switcher                                          | M    | W1                                                  |
| 1.12 | Second brain: a rule that keeps task frontmatter current                                        | S    | Needs Amaury's go, written in the second brain repo |

Fixtures must be invented. No task content from work goes into this repo.

**Redesign (added 2026-12-14), before the exit day.** The window takes the "crisp colour" design (mockup: https://claude.ai/artifact/HSmtLEzog5YTdUS1d9gVoz, page "Proposal 3 · Crisp colour"; decision of 2026-12-14). The task dashboard becomes the centre, threads move to a dock on the right and open as a floating window.

| #   | Task                                                                                                  | Size |
| --- | ----------------------------------------------------------------------------------------------------- | ---- |
| R1  | Zustand store: each part of the window reads only its own data; no visual change                      | M    |
| R2  | Foundation and shell: Tailwind v4 tokens (light and dark), Geist fonts bundled, Radix; new frame      | M    |
| R3  | Dashboard: task columns of step blocks, counts, states, thread buttons, closed switch, first run      | L    |
| R4  | Task view: zoom-open, opaque sheet, steps, plan, start a thread on the task or a step; ⋯ menu, colour | L    |
| R5  | Data: a thread linked to a step; a colour per task in the app's store; the step named to Claude       | M    |
| R6  | Thread dock: filter by all, task or step, "Showing" line, show all, needs-you count, ⌘J               | M    |
| R7  | Thread window: a dialog over the dashboard; conversation, approvals, composer restyled; Esc closes    | L    |
| R8  | ⌘K palette (cmdk), shortcuts, unsorted sessions restyled, dark and reduced-motion pass, real checks   | L    |

Settled with Amaury on 2026-12-14: Esc closes the thread window and Stop moves to ⌘.; the task's ⋯ menu gets "Open the task folder" and "Copy the task id" in R4, "Hide from the board" later; the palette uses `cmdk`.

Exit: Amaury runs one normal work day of threads in the app.

**Checkpoint B.** Continue to M2, or stop here and keep a "thread and task cockpit" beside VS Code. Also decide the open parity items.

**Checkpoint B: continue to M2, decided by Amaury on 2026-12-15** after the exit day. He moves to the app gradually: rebuilding and relaunching during development is what keeps it from being fluid, so M2 starts with an installed app that only changes when he updates it (2.0). Parity items settled: `@` file mentions and the todo list display join M2 (2.10, 2.11), with two items from the parked list (2.12, 2.13).

### M2: Files and terminals

Goal: VS Code is no longer needed during a work day.

| #    | Task                                                                                     | Size | Criteria           |
| ---- | ---------------------------------------------------------------------------------------- | ---- | ------------------ |
| 2.0  | Installed app: `npm run install:app` puts AmorIDE in ~/Applications; same data as dev    | S    |                    |
| 2.1  | File tree: lazy, ignores what `.gitignore` ignores, updates on change                    | M    |                    |
| 2.2  | Read-only viewer with tabs, highlighting and in-file search                              | M    | F2                 |
| 2.3  | Markdown rendered by default, raw toggle, working relative links and images              | M    | R1                 |
| 2.4  | Search across the workspace                                                              | M    | F2                 |
| 2.5  | File paths in chat are clickable; reveal in Finder                                       | M    | F1                 |
| 2.6  | Terminals: several per workspace, each knowing its current folder                        | L    |                    |
| 2.7  | "Send to terminal": typed, not run; adds `cd` when the folder differs; multi-line safe   | M    | C1                 |
| 2.8  | Placeholder fields; values never stored or logged by the IDE                             | M    | C2                 |
| 2.9  | Second brain: a rule fixing the placeholder convention                                   | S    | Needs Amaury's go  |
| 2.10 | `@` file mentions in the message box, from the thread's folder                           | M    | Parity (section 5) |
| 2.11 | Claude's todo list shown in the thread window                                            | S    | Parity (section 5) |
| 2.12 | "New reply" marks survive a restart                                                      | S    |                    |
| 2.13 | macOS notifications when a thread needs me or answers while the app is in the background | M    |                    |

Known limit of 2.8: once typed into the terminal, a value lands in the shell's own history like any typed command. The IDE cannot prevent that; a shell setting can.

Exit: one full work day without opening VS Code.

### M3: Workspaces and mapping

Goal: daily driver, and any repo can become a workspace.

| #   | Task                                                                                                   | Size | Criteria           |
| --- | ------------------------------------------------------------------------------------------------------ | ---- | ------------------ |
| 3.1 | Restore each workspace on restart: files, terminal folders, thread list                                | M    | W2                 |
| 3.2 | Switch under the target time; badge when another workspace waits for me                                | M    | W1, W3             |
| 3.3 | Personal board: one task per project, status from its README                                           | S    | Section 7          |
| 3.4 | Mapping schema, validator and preview screen                                                           | M    | Section 7          |
| 3.5 | Mapping thread: Claude inspects a repo and writes the mapping; confirm, then create. Tested on Keepkin | M    | Section 7          |
| 3.6 | Reliability pass: every error shown with a retry; unfinished features hidden; SDK upgrade checklist    | M    | Pre-mortem 4       |
| 3.7 | Measure every bracketed time in the spec and fix or change the number                                  | S    | W1, T2, T5, K4, F2 |

Exit: two weeks of daily use with VS Code closed. Then R1 is done.

**M3 built on 2026-12-16** at Amaury's request ("build M3, I let you work"), after the M2 exit day passed. All seven tasks wait for review, one file each (m3.1 to m3.7). The mapping format is in [mapping.md](mapping.md), the measured times in [timings.md](timings.md), the SDK upgrade checklist in [sdk-upgrade.md](sdk-upgrade.md). To confirm: the new wording proposed for F2 (search on a repo the size of auto-glm).

## 5. Gap found while planning: chat parity

The spec has no criteria for things the VS Code tab does today and Amaury's skills rely on. A chat that cannot show them is not a daily driver. Proposed split:

- **Must have in M1 (task 1.6):** Claude's questions to me (the option dialogs many skills use), plan mode with its approval, switching permission mode, pasting an image, slash commands and skills typed as text, a visible list of what a subagent or background task is doing.
- **Decided at Checkpoint B (2026-12-15):** `@` file mentions and the todo list display go in M2 (2.10, 2.11); the slash-command menu was built in M1.
- **Already non-goals:** rewind, cost and context display.

Confirmed 2026-12-08. The must-haves are criteria P1 to P6 in spec section 4.

## 6. Test strategy

- **Logic (Vitest):** state machine, task parsers, placeholder detection, path detection, mapping validator. These are pure functions, so they are cheap to test well.
- **App (Playwright driving the Electron app):** one test per critical path, using the fake backend: approve a tool call, stop a thread, switch workspace, send a command to a terminal.
- **Traceability:** each criterion in spec section 4 names the test that covers it. A criterion without a test is not done.
- **Real Claude:** only by hand, at each milestone exit. Automated tests never call Claude.

## 7. Working method

- This repo has its own `CLAUDE.md`, a decision log ([decisions.md](decisions.md)), and this plan, with one file per task under `subtasks/` in the contract format (done 2026-12-09, task 1.1).
- One task is one small change, reviewed before the next starts.
- SDK version pinned exactly. Upgrades are their own task, run against the M0 question list.
- Second brain changes (tasks 1.12, 2.9) are made in the second brain repo, on Amaury's go, not from this repo.

## 8. Releases after R1 (outline only)

- **R2, PR review (J6):** reuse the existing review tool (`review-ui` skill) as a panel, with diff, a copy of PR comments and status, and the linked thread beside it. Planned in detail once R1 is in daily use.
- **R3, inbox and calendar (J7):** Slack, email and calendar hold other people's personal data and work content. Check the employer's data rules before any design. Planned after R2.

## 9. Risks

| Risk                                     | Handling                                                                                     |
| ---------------------------------------- | -------------------------------------------------------------------------------------------- |
| Never finished, motivation lost          | Checkpoints A and B; each milestone ends usable                                              |
| SDK or Claude Code changes under the app | Exact pin, upgrade task, swappable backend                                                   |
| Packaged app cannot start Claude         | Q7 in M0                                                                                     |
| Memory with many threads                 | Q5 in M0; if high, idle threads are closed and resumed on demand                             |
| Task files drift from the contract       | Rule in the second brain; the board shows unreadable tasks as "unreadable", never hides them |
| A session open in two places             | The IDE warns before resuming a session that changed recently outside it                     |
| Chat parity larger than expected         | Section 5 split; decided at Checkpoint B                                                     |

## 10. Open decisions

Settled 2026-12-08: stack (section 2), chat parity split (section 5), M0 budget (one week of side sessions), name (AmorIDE).

Still open:

None at the moment. Tailwind and Zustand come in with the redesign (decided 2026-12-14, with Radix). The lock file is committed since task 1.9.

Settled since: the repo is at `~/PersoDev/AmorIDE` (local git only until Amaury asks for a GitHub remote), and the package manager is npm.

## Sources

- DORA, working in small batches: https://dora.dev/capabilities/working-in-small-batches/
- Tracer bullets and vertical slices: https://cussid-huaz.github.io/agent-brain/concepts/ai/tracer-bullets/
- Planning fallacy and reference class forecasting: https://www.pmi.org/learning/library/planning-fallacy-causes-solutions-project-expectations-6374 and https://arxiv.org/pdf/1302.3642
- Electron security checklist: https://www.electronjs.org/docs/latest/tutorial/security
- electron-vite distribution guide: https://electron-vite.org/guide/distribution
- electron-builder troubleshooting: https://www.electron.build/docs/troubleshooting
- node-pty packaging example: https://github.com/coder/mux/pull/660
- Pylon: https://github.com/iceinvein/pylon
- Craft Agents: https://github.com/lukilabs/craft-agents-oss
- ccplus: https://github.com/kerplunkstudio/ccplus
- Packaged-app Claude binary failure and fix: https://github.com/pingdotgg/t3code/pull/1189
- Agent SDK TypeScript reference: https://code.claude.com/docs/en/agent-sdk/typescript.md
