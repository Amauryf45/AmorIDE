---
id: r5
title: 'Data: steps and colours'
status: in-review
---

# R5 Data: steps and colours

**Milestone:** M1, redesign. **Size:** M.

## Goal

What the redesign adds to the data.

## Done when

- A thread can be linked to a step of its task, kept in the store and changeable later.
- Each task has a colour: a default from the palette, or the one chosen; kept in the app's store, never in the task files; amber is never offered.
- The note to Claude about the task also names the step and its file when there is one.

## Where it stands

Done on 2026-12-14.

- Store migration 6: `threads.step_id`, and a `task_colors` table per workspace and task id. A step is dropped when the thread moves to another task, and refused without a task.
- IPC: `thread:linkStep`, `tasks:colors`, `tasks:setColor`, `tasks:openFolder` (only for a task on the board), each checked at the boundary (`checkColor` takes "#" and six hex digits).
- A thread created on a step is named after the step. Its header has a Step choice beside the Task choice.
- The note to Claude names the step and its file when there is one.
- Colours: a default per task from the palette (the same for the same id); amber is never in the palette.
