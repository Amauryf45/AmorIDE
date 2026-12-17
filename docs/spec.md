# AmorIDE - Spec

**Name:** AmorIDE (chosen 2026-12-08).
**Status:** spec complete (steps 1-7) and plan confirmed, 2026-12-08. See [plan.md](plan.md).
**Nature:** a tool for daily use first. A private GitHub project second.

## 1. Problem and jobs

Pain: prompting Claude from ~7 (up to 15) VS Code tabs. Lost among threads, tasks, files and PRs spread over Jira, Git and local plan files. Personal and work mixed in one window.

| #   | When...                                              | I want...                                                                       | So that...                               |
| --- | ---------------------------------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------- |
| J1  | I have several Claude threads open                   | each thread labeled with its task and state (working, needs me, idle)           | I open the right one first time          |
| J2  | tasks are spread over Jira, Git and local plan files | one visual board with status, subtasks, progress and the linked thread          | I know where we stand at a glance        |
| J3  | Claude gives me a command to run                     | it pre-filled in a terminal, in the right folder, with fields for placeholders  | I only press Enter                       |
| J4  | Claude mentions a file                               | one click to open or reveal it                                                  | I don't hunt for it                      |
| J5  | I read Markdown (plans, skills, flows)               | it rendered readably in place, linked to the file                               | I don't need an artifact each time       |
| J6  | a PR is up for review                                | diff, comments, status and a chat with the linked thread in one place           | I don't switch to Git or the review tool |
| J7  | messages and meetings pile up                        | a filtered inbox, my calendar, and work sessions I can plan on tasks            | I miss nothing                           |
| J8  | I switch between work and personal                   | separate workspaces, each with its own threads, dashboards, files and terminals | the two never mix                        |

## 2. Context and constraints

- Replaces VS Code. Must not depend on VS Code to work (VS Code may be used while building it).
- Desktop app, macOS first. Windows support only if low effort, never a priority.
- English UI.
- Private repo.
- No deadline. "Done" is defined by usefulness, not by date.
- Scale target: about 15 threads visible and readable at once.
- Workspaces (J8) are a core building block: two at first (work, personal), more later.
- Claude threads use a custom chat UI built on the Claude Agent SDK (decision: option B), behind a swappable thread backend interface (fallback: real Claude CLI in a terminal tab plus hooks).
- The IDE never reads, stores or asks for credentials. Login stays with Claude Code itself.
- Lives in its own repo. The second brain is a workspace the IDE opens, through a documented file format. Open: how the second brain adapts to that format (skill or other).

## 3. Story map (draft)

| Orient                         | Work                             | Run                               | Review                      | Read               |
| ------------------------------ | -------------------------------- | --------------------------------- | --------------------------- | ------------------ |
| See tasks and threads (J1, J2) | Talk to Claude in a thread       | Run commands Claude gives me (J3) | Review PRs with Claude (J6) | Read Markdown (J5) |
| Switch workspace (J8)          | Open a file Claude mentions (J4) |                                   |                             |                    |
| Inbox and calendar (J7)        |                                  |                                   |                             |                    |

Hand use of VS Code today: talk to Claude, open and navigate files, search across and inside files, several terminals. No hand editing of code.

## Research notes: Agent SDK (2026-12-08, from official docs via subagent, quotes not yet re-checked by hand)

- Loads out of the box: CLAUDE.md, .claude/rules, skills, commands, subagents, hooks, permission rules (default settingSources = user, project, local). Project .mcp.json loading: unconfirmed.
- Approvals: canUseTool callback can stay pending indefinitely, so a custom approval card is possible.
- Sessions: listSessions, getSessionMessages, resume, fork. CLI and VS Code sessions share history on the same machine; resuming one in two places at once can mix messages.
- Thread state: running (init to result), waiting (pending canUseTool or Notification hook), done (result or Stop hook). "Idle" is not an SDK event, derive it.
- Each session is one claude subprocess (docs suggest about 1 GiB RAM per agent as a starting point). Electron packaging needs care (asarUnpack, signing, notarization).
- Must rebuild: whole UI, approval cards, state machine, @-mentions, slash menu, rewind UI, todo and task display, cost and context display.
- Auth: docs say third parties may not offer claude.ai login or route requests through subscription credentials; API key expected. An end user signing in to the unmodified Claude Code binary is allowed. A personal app is not addressed directly.
- Reference: Pylon (github.com/iceinvein/pylon, MIT): Electron plus Agent SDK, multi-session tabs, macOS.

## 4. Releases and acceptance criteria

Releases: R1 = daily driver (J8, J1, J2, J3, J4, J5, search, terminals). R2 = PR review (J6). R3 = inbox and calendar (J7). Build order inside R1: threads first (riskiest), then dashboard, then the rest.

Scope decisions: the R1 dashboard reads local task files only. Claude, inside threads, updates those files after reading Jira and Git. No direct Jira or GitHub link in R1. Placeholders in commands use a fixed convention (for example `<KEY>`), enforced by a rule in the second brain. Files are viewed, not edited.

Format: WHEN something happens, the IDE SHALL do something. Values in [brackets] are guesses to confirm.

Workspaces (J8)

- W1. WHEN I switch workspace, the IDE SHALL show only that workspace's threads, tasks, open files and terminals, in under 300 ms (measured 15 ms on 2026-12-16, see [timings.md](timings.md)).
- W2. WHEN I reopen the IDE, it SHALL restore each workspace's open files, terminal folders and thread list.
- W3. WHEN a thread in another workspace needs my approval, the workspace switcher SHALL show a badge.

Threads (J1)

- T1. The IDE SHALL list all threads of the workspace with title, linked task, state and last activity. The states are (changed 2026-12-09; the first list was running, waiting for me, idle, done):
  - working: a turn is running.
  - needs me: an approval is asked and not answered. This wins over working.
  - background work: the turn is over, but a subagent or a background command of the thread still runs. The thread starts a new turn by itself when it ends.
  - idle: nothing runs. There is no separate "done": a thread whose turn ended is idle.
  - interrupted: the app was closed while the thread was busy (see T6).
  - error: the backend failed. Later events do not hide it.
- T2. WHEN a thread starts waiting for approval, its state SHALL change in under 1 s (measured 44 ms on 2026-12-16) and an approval card SHALL show the tool and its input.
- T3. WHEN I open a thread started in VS Code, the IDE SHALL resume it with its full history.
- T4. WHEN I create a thread, the IDE SHALL ask me to link a task or choose "no task". The link SHALL stay editable later, and SHALL be offerable again when a matching task is created or updated.
- T5. WHEN I click Stop, the thread SHALL interrupt in under 2 s (measured 29 ms in the window and 55 to 82 ms with real Claude).
- T6. WHEN the app restarts, the thread list SHALL come back, and threads that were working, waiting for me or in background work SHALL show as "interrupted" with a Resume button. Resume reopens the thread with its history and does not send anything.

Tasks (J2)

- K1. The IDE SHALL list the workspace's open tasks with status, subtask progress (done out of total) and linked threads.
- K2. WHEN I expand a task, the IDE SHALL show its subtasks and its plan, rendered.
- K3. WHEN I click a linked thread, the IDE SHALL focus it.
- K4. WHEN a task file changes on disk, the board SHALL update in under 2 s without a reload (measured 222 ms on 2026-12-16).

Files, terminals, Markdown (J3, J4, J5)

- F1. WHEN Claude mentions a file path that exists, it SHALL be clickable and open in the viewer. A second action SHALL reveal it in Finder.
- F2. Search across the workspace SHALL return in under [1 s], respect .gitignore, and work inside the open file too. Measured 2026-12-16: 0.3 s in the window, 0.2 to 0.5 s on the second brain and rate-repository, but about 10 s for a rare word in auto-glm, where reading the files is the limit. A new wording is proposed in [timings.md](timings.md), to confirm.
- R1. WHEN I open a .md file, it SHALL render by default, with a toggle to raw.
- C1. WHEN I click "send to terminal" on a code block, the command SHALL be typed into the chosen terminal, with the correct cd if needed, and SHALL NOT run until I press Enter.
- C2. WHEN a command contains placeholders, the IDE SHALL show one input field per placeholder first. Values SHALL never be saved or logged.

Chat parity with the VS Code tab (added and confirmed 2026-12-08)

- P1. WHEN Claude asks me a question with options, the IDE SHALL show the options and send back my choice or my free text.
- P2. WHEN a thread in plan mode proposes a plan, the IDE SHALL show it rendered, with approve and reject.
- P3. The IDE SHALL show each thread's permission mode and let me switch it at any time.
- P4. WHEN I paste an image into the input, it SHALL be attached to my message.
- P5. WHEN I type a slash command or a skill name as text, it SHALL run as it does in Claude Code.
- P6. WHEN a subagent or a background task runs, the thread SHALL show what is running and its state.

Decided at Checkpoint B, not before: a picker for `@` file mentions and the todo list display. The slash-command menu was on this list and was built on 2026-12-09 at Amaury's request.

## 5. Non-goals for Release 1 (confirmed 2026-12-08)

- No code editing (viewer only).
- No Jira or GitHub API connection.
- No PR review (R2), no inbox or calendar (R3).
- No Windows or Linux work.
- No sharing or distribution, no credential handling.
- No plugin or extension system.
- No built-in git UI (confirmed: the VS Code Git panel is not used today).
- No rewind UI, no cost or context display.
- No cloud sync, no multi-user.

## 6. Pre-mortem (mid-2027: it failed or was abandoned)

Amaury's reasons, most likely first:

1. Never finished, lost motivation.
2. Claude became so good that no interface is needed to follow the work.
3. Someone else built a better option.
4. The Claude integration (and any feature) does not work reliably, so it is painful to use.

Proposed mitigations (milestones M0 to M3 and the two checkpoints confirmed 2026-12-08, the rest still proposed):

1. Motivation: build in milestones that each give something usable (M0 spike of SDK threads in Electron, M1 threads plus task board, M2 files and terminals, M3 workspaces polish). Stop-or-continue checkpoint after M0 and after M1. Stopping at a checkpoint is a valid outcome, not a failure.
2. Claude too good: keep the value in the files (task data contract, rules, placeholder convention) so it survives even if the UI is dropped.
3. Better option appears: the thread backend stays swappable and the task contract stays tool-neutral, so switching costs little.
4. Reliability: spike first. Pin the SDK version. A feature that does not work fully is disabled, not half-shown. Backend errors are always shown with a retry, never a blank screen.

Extra risks raised by the research: task files drifting out of the expected format, Claude Code updates changing behavior under the app.

## 7. Task data contract (draft)

What exists today in the second brain (surveyed 2026-12-08, no ticket details recorded here):

- 57 work task folders under projects/work/tasks, 387 Markdown files. 40 folders have a plan.md, 56 a spec.md, 38 a subtasks/ folder.
- No YAML frontmatter anywhere. Metadata is bold lines: plan.md has Ticket, Created, Updated. Subtask files have a Status line.
- Status vocabulary is already a de facto convention: `[ ] todo`, `[~] in progress`, `[x] done` (about 200 uses), with free text after it and a few outliers (in review, merged, dropped, long sentences).
- Subtasks are files named tN.M-slug.md. Plans use checkboxes (38 plans).
- Nothing links a task to a Claude thread.
- Personal projects have a README.md with a Status line, not plan.md and subtasks.

Proposed contract (new and edited tasks):

- A task is a folder. plan.md is its entry point and starts with YAML frontmatter: id, title, status (todo, in-progress, in-review, done, dropped), updated, jira (optional), prs (optional list of URLs).
- Each file in subtasks/ starts with frontmatter: id, title, status (same values).
- Progress on the board is computed: done subtasks over total subtasks.
- The IDE parser also reads the legacy bold-line format (`**Status:** [x] done`) read-only, so the 57 existing tasks show up without migration.
- Thread to task links live in the IDE's own store (session id mapped to task id), not in task files, because session ids are local and short-lived. When a thread is linked, the IDE tells it which task and files it belongs to, if I say yes: it asks before the first message that follows, shows the text it would add, and adds it before that message (changed 2026-12-11; the first wording had no question).
- A rule in the second brain (.claude/rules) tells Claude to keep the frontmatter current. A skill may later migrate old tasks (to be built with skill-creator, not by hand).

Confirmed 2026-12-08: frontmatter for new and edited tasks with a read-only legacy fallback; thread links stored by the IDE, not in task files.

Personal side and project workspaces:

- On the personal side, each project is one task on the board (for example the IDE itself, or a side app). Its status comes from the project README.
- A project repo can also be opened as its own workspace (its own window), because the repo holds its own tasks and subtasks. That needs an adapter: a small per-workspace declaration of where tasks live and how their fields map to the contract (task source, status field, subtask pattern).
- No hand-written adapters. The IDE only ships a description of what it needs (the task contract plus a mapping schema). Opening a repo as a workspace starts a mapping thread: a Claude thread reads that description, inspects the repo, and writes the mapping. The IDE validates the mapping, shows a preview (tasks found, status counts), and creates the workspace only after Amaury confirms.
- Confirmed 2026-12-08: the mapping is stored by the IDE, not inside the repo, so repos stay untouched. The mapping thread lands in milestone M3.
- Real example found 2026-12-08: Keepkin (~/PersoDev/AppFriends/keepkin) keeps tasks in docs/tasks/phase-N-name/TNNN-*.md with blockquote headers (Phase, Status TODO or DONE, Priority, Estimated effort, Depends on, Blocked by), TODO and DONE templates, and specs in docs/specs. This is a third format next to the second brain's bold-line one, which shows why a mapping is needed.

## Open questions

- Agent SDK auth: work threads use the employer's Claude plan (login prompted by Claude Code itself today). Personal use with a plan login is a grey area in Anthropic's docs; sharing the app requires API keys. Amaury stated on 2026-12-08 that the login is OK.
- Chat parity gap found while planning: closed by criteria P1 to P6 in section 4; `@` mentions, slash menu and todo display are decided at Checkpoint B.
- Machine: 32 GB RAM. Measure real memory per thread in an early spike.
- Task data contract and mapping thread: confirmed in section 7. No open question left in the spec itself; the M0 spike ran on 2026-12-08 and 2026-12-09; its results are in [m0-findings.md](m0-findings.md).
- Release slicing: confirmed (R1 daily driver, R2 PR review, R3 inbox and calendar).
