---
id: r6
title: Thread dock
status: in-review
---

# R6 Thread dock

**Milestone:** M1, redesign. **Size:** M.

## Goal

The thread list on the right follows what is selected.

## Done when

- All threads with nothing selected, a task's threads when a task is open, a step's threads when a step is selected.
- "Showing" line with × to remove a filter, "show all" without leaving the task, the needs-you count, "New thread" on the selection, ⌘J to the next thread that needs me.

## Where it stands

Done on 2026-12-14.

- Every thread when nothing is selected; a task's threads when a task is open; a step's threads when a step is selected.
- "Showing" line with a chip per filter (× removes it), "N other threads · show all" without leaving the task, the needs-you count, "New thread on …" following the selection, ⌘J and the button for the next thread that needs me, the unsorted sessions.
- Each row: the task's colour, the name, the state with its mark and word, when it last did something, and the task › step (or "No task").
- Rows keep their order; each row re-renders only when what it shows changes.
