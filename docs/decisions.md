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
