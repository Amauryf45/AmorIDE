---
id: r3
title: Dashboard
status: in-review
---

# R3 Dashboard

**Milestone:** M1, redesign. **Size:** L.

## Goal

The task dashboard of the mockup: one column of step blocks per task.

## Done when

- Columns show the count of steps done, the step blocks by status, the needs-you and working badges, and the threads under each column.
- "N open tasks" heading, the done-and-dropped switch, and a first-run screen to choose the tasks folder.
- Columns update when task files change on disk.

## Where it stands

Done on 2026-12-14.

- One column per task: id, the badge of its threads ("Needs you", working, stopped), the big count of steps done, one block per step (first at the bottom; solid done, outlined in progress, striped in review, dashed to do, crossed dropped), the title and status. Over 24 steps, a column shows the share of each status instead of one block each.
- Threads of a task are listed under its column; one click opens them.
- "N open tasks" with the steps done, threads that need me and threads working; done and dropped tasks behind one switch; the first-run screen asks for the tasks folder; the folder changes from the app menu.
- Columns update when task files change on disk (the K4 test still passes in under two seconds).
