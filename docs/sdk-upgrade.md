# Upgrading the Claude Agent SDK

The SDK is pinned to an exact version in `package.json` (`@anthropic-ai/claude-agent-sdk`). Claude Code changes under the app when it moves, so an upgrade is a task of its own, never a side effect of another install. Do it on a quiet day, with the installed app as the fallback.

## What the app relies on

Everything goes through `src/main/backend/sdk.ts`. These are the parts that broke or would break silently:

| Relied on                                                                                                                                                                                                                             | Where                                        | What a change would do                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `query()` options: `includePartialMessages`, `settingSources`, `pathToClaudeCodeExecutable`, `canUseTool`, `resume`, `permissionMode`                                                                                                 | `SdkBackend.start`                           | No streaming, no skills or rules, no approval cards, or no start at all in the packaged app |
| `Query` methods: `interrupt`, `setPermissionMode`, `stopTask`, `supportedCommands`                                                                                                                                                    | `SdkBackend`                                 | Stop (T5), the mode switch (P3), stopping a subagent (P6), the `/` menu                     |
| `listSessions`, `getSessionMessages`                                                                                                                                                                                                  | sessions and history                         | The unsorted list and resumed history (T3)                                                  |
| Message types and subtypes: `system/init`, `system/status`, `system/commands_changed`, `system/task_started`, `task_progress`, `task_notification`, `task_updated`, `background_tasks_changed`, `stream_event`, `assistant`, `result` | `SdkBackend.handle`                          | Thread states (T1), subagents and background work (P6), the todo list                       |
| The text `[Request interrupted by user` in history                                                                                                                                                                                    | `SdkBackend` (history)                       | An interrupted turn shows as a normal message                                               |
| Env `CLAUDE_CODE_ENABLE_TASKS` and `CLAUDE_CODE_ENABLE_TODO_TOOLS` set to `true`                                                                                                                                                      | `childEnv`                                   | No todo list in app threads (found in M2 with a real call)                                  |
| Todo tools `TaskCreate`, `TaskUpdate` (and the older `TodoWrite`) and their input shape                                                                                                                                               | `model.ts` (`TODO_TOOLS`)                    | The todo list stays empty                                                                   |
| The `claude` binary shipped in the SDK package, unpacked from the archive                                                                                                                                                             | `unpackedClaudePath`, `electron-builder.yml` | The installed app cannot start a thread                                                     |

## Checklist

1. Read the SDK's changelog between the two versions. Note anything about the items above.
2. Change the exact version in `package.json`, run `npm install`, and commit the lock file with it (a dependency update).
3. `npm run check`. The logic and window tests use the fake backend, so they only catch type changes.
4. Real checks, each one real Claude call, run from the repo with the app closed:
   - The smoke run: `AMORIDE_SMOKE=1 AMORIDE_SMOKE_CWD=/some/empty/folder npx electron .` (unset `ELECTRON_RUN_AS_NODE` first if the shell has it). It must report `ok: true` with streamed deltas.
   - In `npm run dev`: one thread through a tool approval, Stop during a long answer, a mode switch, a subagent, a todo list, `/` menu, resume of a session from the unsorted list.
5. `npm run install:app`, then one thread in the installed app (the packaged binary path is the usual break).
6. Write the new version, the date and what changed in `docs/decisions.md`.

If any real check fails and the fix is not obvious: go back to the old version. The installed app keeps working on it meanwhile.
