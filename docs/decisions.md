# Decision log

Append-only. Never rewrite a past entry; add a new one that replaces it.

Format: `[YYYY-MM-DD] DECISION: ... | REASONING: ... | CONTEXT: ...`

[2026-12-08] DECISION: The IDE lives in its own private repo. The second brain is a workspace the IDE opens, through a documented file format | REASONING: the tool must work for any repo, and the second brain must stay usable without it | CONTEXT: spec section 2

[2026-12-08] DECISION: Claude threads use a custom chat UI on the Claude Agent SDK, behind a swappable thread backend. The fallback is the real Claude CLI in a terminal plus hooks. The IDE never reads, stores or asks for credentials | REASONING: only a custom UI can show thread state, approvals and subagents the way the jobs J1 and J2 need; the swappable backend limits the cost of an SDK change | CONTEXT: spec sections 2 and 6, plan section 3

[2026-12-08] DECISION: Three releases (R1 daily driver, R2 PR review, R3 inbox and calendar). R1 is built in milestones M0 to M3, with a stop-or-continue checkpoint after M0 and after M1 | REASONING: the first failure in the pre-mortem is "never finished", so each milestone must end with something usable and stopping must be a valid outcome | CONTEXT: spec sections 4 and 6, plan section 4

[2026-12-08] DECISION: Tasks are read from files with YAML frontmatter (id, title, status, updated, optional jira and prs), with a read-only reader for the older bold-line format. Links from thread to task are stored by the IDE, not in task files. Other repos are mapped by a Claude thread that writes a mapping the IDE validates | REASONING: files keep their value if the UI is dropped; session ids are local and short-lived; three task formats already exist | CONTEXT: spec section 7

[2026-12-08] DECISION: Name AmorIDE. Stack: Electron with electron-vite and electron-builder, React, TypeScript strict, the Agent SDK pinned to an exact version. Chat parity criteria P1 to P6 join Release 1 | REASONING: the stack matches open-source apps that already run the Agent SDK in Electron; a chat without the parity items is not a daily driver | CONTEXT: plan sections 2 and 5

[2026-12-09] DECISION: A thread has a fifth state, "Background work", for a turn that ended while subagents or background commands still run | REASONING: such a thread starts a new turn by itself when they finish, so showing it as idle would be wrong | CONTEXT: m0-findings.md, Q9. Not in the spec's list of states (T1) yet

[2026-12-09] DECISION: The `/` menu is built now, not decided at Checkpoint B | REASONING: Amaury missed it on first use, and the SDK gives the list before the first message at no cost | CONTEXT: spec section 4, plan section 5

[2026-12-09] DECISION: Checkpoint A is Go. M1 starts on the Agent SDK backend, with two M0 points open: the logged-out case was never seen, and the packaged app has no terminal yet | REASONING: seven of the nine M0 questions pass and none failed; the terminal belongs to M2 | CONTEXT: m0-findings.md

[2026-12-09] DECISION: A thread's state is worked out in one place from what the backend reports, in this order: error, interrupted, needs me, working, background work, idle. A pending approval wins over "working", and an error is never hidden by later events | REASONING: the state is what the thread list is for, so it must be the same whatever the backend and testable without a window; a thread that waits for me is stuck even if it also streams | CONTEXT: src/main/backend/state.ts, task 1.4. The spec's criterion T1 lists other states (running, waiting for me, idle, done) and is not edited yet

[2026-12-09] DECISION: Spec criteria T1 and T6 are edited to the states the code has: working, needs me, background work, idle, interrupted, error. There is no "done" state. Resume after a restart reopens the thread with its history and sends nothing | REASONING: a thread whose turn ended can always take another message, so "done" and "idle" were the same thing; sending "continue" by itself after a restart would act without being asked | CONTEXT: docs/spec.md section 4, asked by Amaury on 2026-12-09

[2026-12-09] DECISION: The IDE store is a SQLite file read through Node's built-in `node:sqlite`. It holds pointers only (workspace, title, folder, session id, task link, last state), never message text | REASONING: the built-in module works in Electron 44 without a native build, which was the risk named for the packaged app; the conversation already lives in Claude Code's session files, and a second copy would be a second place to leak from | CONTEXT: src/main/store.ts, task 1.2

[2026-12-09] DECISION: Closing the window quits the app, on macOS too | REASONING: the conversation on screen lives in the window; an app left running without it would keep threads working where nobody sees them | CONTEXT: src/main/index.ts. To revisit if threads should keep running with the window closed

[2026-12-09] DECISION: The window is told a thread is idle only after it has been idle for 300 ms, except after a turn that was stopped or failed | REASONING: between its last subagent ending and its own next turn a thread is idle for about 25 ms (measured on Claude Code), and nothing can tell in advance that a turn is coming; a later "thread finished" notice must not fire on that | CONTEXT: src/main/backend/state.ts, task 1.4

[2026-12-11] DECISION: The task board is a list by status with the selected task beside it, not columns of cards. It is the first view of the app. Done and dropped tasks are hidden until asked for | REASONING: a rendered plan needs width, which a column of cards does not have; 24 of the 57 existing tasks are done and would bury the open ones | CONTEXT: src/renderer/src/TaskBoard.tsx, task 1.10, spec K1 to K4

[2026-12-11] DECISION: A dropped subtask is left out of progress. An older task, which has no status of its own, takes it from its subtasks, and reads as "not known" when it has none | REASONING: progress should say how much work is left; guessing a status for a task that gives none would put wrong information on the board | CONTEXT: src/main/tasks/reader.ts, tasks 1.9 and 1.10. On the real folders this leaves 19 of 57 tasks as "not known" until they carry a status

[2026-12-11] DECISION: There are two workspaces with fixed names, Work and Personal. A thread never changes workspace. The workspace that is not in front shows how many of its threads need me, which the plan had in M3 | REASONING: the spec asks for two at first and more later; a count on the other workspace costs little and a waiting thread that nobody sees defeats the point of the app | CONTEXT: src/main/store.ts (third store version), src/renderer/src/App.tsx, task 1.11, spec W1 and W3
