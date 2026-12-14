---
id: r1
title: Zustand store
status: in-review
---

# R1 Zustand store

**Milestone:** M1, redesign. **Size:** M.

## Goal

Move what the window knows into a Zustand store, so that each part of the window reads only its own data. A streamed word re-renders the message being written, not the thread list, the header or the past messages.

## Done when

- The window's state lives in a store; `model.ts` keeps its pure reducer, which the store calls.
- The thread list, each row, the header, the past messages, the message being streamed and the message box each read their own slice.
- Actions that call the main process live outside the components, so parts no longer pass a dozen callbacks down.
- A logic test shows that a streamed word leaves the past messages and the other threads untouched (same objects), which is what lets the parts skip re-rendering.
- All logic and window tests pass, with no visual change.

## Where it stands

Done on 2026-12-14, with the rest of the redesign.

- `store.ts`: a Zustand store holds the threads (through the reducer of `model.ts`), the workspaces, what is in front in each workspace, the boards, the task colours, the drafts, the clock and the open forms.
- `actions.ts`: everything that changes the store and talks to the main process. Components call it directly; no callback is passed down any more.
- Each part reads its own slice with a selector (`useShallow` where it reads several fields). The past messages are a memoized list that a streamed word does not touch; only the reply being written re-renders. Following the end of the conversation watches the size of the content, so the conversation itself does not re-render for each word.
- Logic test: a streamed word leaves the past messages, the subagents, the approvals and the other threads as the same objects (`store.test.ts`).

Done together with R2 to R7 rather than first on the old window: the old window was being replaced, so a store written for it would have been rewritten at once.
