# M0 spike findings

The nine questions come from the plan. Budget: one week of side sessions. Started and mostly answered on 2026-12-08.

| #   | Question                                              | Status                                                           |
| --- | ----------------------------------------------------- | ---------------------------------------------------------------- |
| Q1  | Does a thread stream into an Electron window?         | Pass                                                             |
| Q2  | Do settings load as in VS Code?                       | Pass. Connectors arrive a moment after the session starts        |
| Q3  | Can I approve from my own card?                       | Pass, with one thing to know about allow rules                   |
| Q4  | Can I resume a VS Code thread?                        | Pass, on a copy of a real session and in the window              |
| Q5  | Is thread state reliable with 8 threads at once?      | Pass. About 290 MB per idle thread                               |
| Q6  | Does login work without the app touching credentials? | Logged-in case passes. Logged-out case not tested                |
| Q7  | Does a packaged `.app` work?                          | Thread part passes after one fix. Terminal part: no terminal yet |
| Q8  | Does Stop work?                                       | Pass: 55 to 82 ms                                                |
| Q9  | Does a thread behave like Claude Code?                | Pass for all six parity criteria (P1 to P6)                      |

How each was checked:

- `scripts/ui-check.mjs` clicks the real buttons in the real window (Q3, Q4 in the window, Q8, layout).
- `scripts/ui-check-extras.mjs` does the same for skills, image paste and subagents (Q9).
- `scripts/probe.mjs` calls the SDK without the UI (Q2, Q4, Q5, Q9).
- Smoke mode sends one prompt through the whole app, in development and in the packaged app (Q1, Q7).

## Still open before Checkpoint A

- Q6: the logged-out case. Needs logging out of Claude Code on purpose.
- Q7: a terminal in the packaged app. There is no terminal yet (milestone M2), so native modules are unproven.
- Stop on one subagent: the button exists and calls the SDK, but no check clicks it.
- Pasting an image from a real clipboard (the check builds the paste event by hand).
- Stop while a tool or a subagent is running.
- Deny on the approval card (only Allow was clicked).
- Whether the managed security hooks apply to threads started by the app.

## Q1: streaming (pass)

Smoke run in an empty folder, prompt "Reply with exactly: hello from AmorIDE":

- The UI received the text as stream deltas (2 deltas for this short reply), then the final result. The text on screen matched.
- Turn time: 1.2 to 1.5 s.
- Path exercised: UI, preload bridge, main process, SDK, Claude Code subprocess, and back.
- The window ran with `sandbox: true` and context isolation on.

## Q2: settings (pass)

Probe in the second brain folder, in plan mode, one short prompt:

- **Rules load.** The reply started with the canary that a rule file in that repo asks for.
- **Skills load:** 66 skills, including the project's own (commit, pr-review, task-workflow, review-ui and others). 102 slash commands. 17 agent types. 10 plugins.
- **Connectors load, a moment late.** At session start the list is empty or "pending". A few seconds later 6 were connected (Atlassian, Slack, Google Drive, Google Docs, Figma, Claude Docs) and 14 needed sign-in. The same set as in VS Code.
  - Consequence for the app: the first message of a session does not list connector tools. The app must ask again (`mcpServerStatus`) or listen for the change, and must not show "no connectors" from the first message.
  - Not explained: sessions in an empty folder listed no connector at all, even later in the smoke run. Only checked at start there.
- **Model follows the folder's settings.** The same machine gave three different models depending on the folder and on which settings were loaded.
- The session reports its login source as "none", meaning no API key is in play: it runs on the Claude Code login.

## Q3: approval card (pass)

- In "Ask before acting" mode, with the user's own settings left out, a Write call waited. The thread state became "Needs you", the card showed the tool and the file, Allow let it through, and the file was created.
- **Thing to know:** the user's settings on this machine hold about 3,500 allow rules, including bare `Write` and `Edit`. Claude Code applies allow rules before it asks the app. So with the normal settings, the card never shows for those tools, in any mode. The first run of the check proved it: the file was written with no card. This is how Claude Code works in VS Code too, not an app bug.
- Switching permission mode from the app works, including before the first message.

## Q4: resume (pass)

- Listing: 54 sessions for the second brain folder, in about 125 ms, all with a title or summary.
- History is readable from Claude Code's own session files (`getSessionMessages`).
- A **copy** (fork) of a real session from 2026-12-04 was resumed. Claude quoted the first words of its first message correctly, so the history was in context. The copy was deleted afterwards; the original was never written to.
- In the window: opening a past session shows its messages (user turns, replies, tool rows), then "Resumed here.".
- Claude Code stores a click on Stop as a user message, `[Request interrupted by user]`. The app shows it as "You stopped this turn.".
- Sessions get a title on their own (the test session became "Hello.txt file creation").
- Sessions started through the SDK appear in the SDK's session list by default. The SDK documents that IDE pickers hide them; not verified in VS Code.
- Limits of the spike: long sessions show their last 300 items only. Nothing prevents opening a session that is live elsewhere.

## Q5: eight threads at once (pass)

Eight sessions started together in an empty folder, each asked to count to 120:

- All eight streamed, and all eight went running, then idle, with exactly one result each. Turn time 5.4 to 6.6 s, so they did not slow each other down much.
- Memory per thread: about 315 MB while running, about 290 MB when idle. Total for eight: 2.5 GB at peak, 2.3 GB idle.
- Idle CPU: 0.1 to 0.3 % per thread.
- Rough projection: 15 open threads is about 4.5 GB. Real threads with a large context may use more; not measured.
- The Claude Code process stays alive while a thread is open. Leaving the read loop closes the session, so "idle" memory is only freed by closing a thread (it can be resumed later).

## Q7: packaged app (thread part passes)

- `electron-builder --mac --dir` produces `dist/mac-arm64/AmorIDE.app`, unsigned, 707 MB: 393 MB is the Claude Code binary, 289 MB is Electron.
- **First run failed** with `spawn ENOTDIR`, the failure another project reported. The SDK looks for its binary inside the app archive, where programs cannot be run.
- **Fix:** the packager already puts a real copy next to the archive (`app.asar.unpacked`). The app now passes that path to the SDK (`pathToClaudeCodeExecutable`). The smoke run then passed in the packaged app, and still passes in development.
- Not done: signing and notarization (not needed to run it on this machine), and a terminal.

## Q8: Stop (pass)

- Clicking Stop during a long reply brought the thread back to idle in 55 to 82 ms over four runs. The target in the spec is under 2 s.
- The SDK reports the stopped turn as an error result (`error_during_execution`). The app remembers that Stop was clicked and shows "You stopped this turn." instead of an error.

## Q9: parity with the VS Code tab (partly answered)

- **Claude's questions to the user** reach the app as an approval request for the tool `AskUserQuestion`, with the question and its options. Answering means allowing it with an `answers` field added. Claude then received the choice ("CHOICE=Coffee").
- **Plan mode:** the plan reaches the app as an approval request for `ExitPlanMode`, with the plan text and the path of the plan file. Refusing it left the folder untouched. Claude writes the plan to its own plan file while in plan mode.
- **Slash commands typed as text** work: `/context` came back as a Markdown report, with no model call.
- **Skills typed as text** work: a project skill run as `/hello-probe 7` replied with its fixed line and the argument. Checked through the SDK and by typing it in the window.
- **The "/" menu:** the SDK gives the full list of skills and commands (`supportedCommands()`), with a description, an argument hint, aliases and a marker for Claude Code's own commands. It answers about one second after a thread starts, before any message, with no Claude call (102 entries in the second brain folder). A `commands_changed` message replaces the list when skills are found later. The window shows the list when a message starts with `/`, filters as you type, and completes the name with Enter, Tab or a click. Checked in the window by `scripts/ui-check-slash.mjs`. Not checked: whether each of Claude Code's own commands in that list does something useful in an SDK thread (only `/context` was run).
- **Images** work: an image block in the user message is seen by Claude (a red square was called "Red"). In the window, pasting an image shows a thumbnail before sending and in the sent message. Limits enforced in the main process: 5 images per message, 5 MB each, PNG, JPEG, GIF or WebP.
- **Subagents and background commands** are fully reported by the SDK, as "tasks":
  - `task_started` gives a title, the agent type, the kind (subagent or shell command), the tool call that started it, and the parent task when a subagent started it.
  - `task_progress` gives what it is doing now, the last tool, and counters (tool calls, tokens, time).
  - `task_notification` gives the final status and a written report.
  - Messages written by a subagent carry the id of the tool call that started it, so each of its tool calls can be shown as a step of that subagent.
- **The window shows them** in a panel beside the conversation: one card per subagent or command, with a state rail, live activity, counters, steps, the final report and a Stop button. Commands started by a subagent sit inside its card. The thread list shows how many run alongside each thread. Checked in the window with two subagents and a background command running at once.
- **A thread can be idle and still have work running.** A turn can end while subagents or background commands still run. The thread then starts a new turn by itself when they finish, with no message from the user. The app has a fifth state for this, "Background work", and wakes the thread when output arrives again. A state machine with only running and idle would show such a thread as finished.
- So all six parity criteria (P1 to P6) have a working path. Only P4, P5 and P6 are built in the window; P1 and P2 (questions and plan approval) are proven through the SDK but still show as a plain approval card.

## Layout bug found by use (fixed)

- On a long thread the whole window scrolled, so the header and the message box went off screen. Now only the message area scrolls. The check asserts that the page does not scroll and that both stay on screen.
- One long unbroken line (a file path) widened the whole column past the window edge. Fixed.

## Observations

- **SDK version:** `@anthropic-ai/claude-agent-sdk` 0.3.337, pinned exactly. It ships its own Claude Code binary, version 2.1.337. The Claude Code installed on the machine is 2.1.322. So threads in the app can run a different Claude Code version than the terminal does.
- **Module format:** the SDK is an ES module. The main process loads it with `import()`, which the build keeps as is.
- **The session announces itself on every turn**, not once. The app shows it once.
- **Messages the spike does not render yet:** `system/hook_started`, `system/hook_progress`, `system/hook_response`, `system/status`, `system/commands_changed`, `system/thinking_tokens`, `rate_limit_event`. The UI counts them under "events not shown yet".
- **Markdown:** single line breaks inside a paragraph are joined, as Markdown does. A reply of one number per line shows as one flowing paragraph.
- **Trap:** a shell started by a VS Code extension sets `ELECTRON_RUN_AS_NODE`, which makes Electron run as plain Node and crash at start. See the README.
- **Not explained:** one line `sandbox_extension_issue_file failed ... Operation not permitted` at start. It appeared when the app was launched from a restricted shell. To check from a normal terminal.
