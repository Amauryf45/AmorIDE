---
id: r4
title: Task view
status: in-review
---

# R4 Task view

**Milestone:** M1, redesign. **Size:** L.

## Goal

Opening a task: the column zooms open onto an opaque sheet.

## Done when

- Progress bar, steps (select one), plan, "Start a thread" on the task or on the selected step.
- The ⋯ menu: colour (palette and any colour, back to default), open the task folder, copy the task id.
- Esc goes back to the dashboard.

## Where it stands

Done on 2026-12-14.

- A column opens into the task on an opaque sheet, with a zoom. Esc or "All tasks" goes back.
- Progress bar, ticket and PRs, problems, the list of steps (select one), and on the right the plan rendered, or the file of the selected step.
- "Start a thread on this task" or "on step t1.2" opens the new-thread form with the task and step chosen.
- The ⋯ menu: the colour (nine swatches, any colour through the system picker, back to the default), open the task folder in Finder, copy the task id. "Hide from the board" is left for later, as agreed.

Changed on 2026-12-14 after Amaury tried it on real tasks: the plan and the step files are long and did not fit a narrow column beside the steps. The document now takes the whole sheet, at a reading width. The steps are a side menu: "Steps" at the top left opens it over the document, picking a step (or "Plan") shows that file and closes it, Esc closes it before leaving the task. Clicking the progress bar also opens it. The dashboard no longer shows around the sheet.

Changed again on 2026-12-14: the "Steps" button became a rail fixed on the left edge of the sheet, with a block per step (filled, empty or hatched, as on the dashboard) and the count done. Resting the pointer on the rail slides the steps open; leaving them closes them after a short delay. A click or Enter on the rail still opens them for the keyboard. The progress bar above the document moved into this rail. The task's id, title and ticket stay at the top while the document scrolls, and the title shrinks once it does. On the dashboard, "Show N done or dropped" moved under the columns, like "load more".

Then: the rail is part of the list. On hover the list grows out of the rail, from its width, and each block of the rail travels and reshapes into the square at the start of its step's row. Closing plays it back into the rail. With reduced motion the list just appears and goes.

Polish: the text, the row borders and the selected row's frame now fade in once the blocks are nearly in place, instead of being revealed half-drawn by the growing panel. The selected block carries its black frame on the way and hands it to its row. The list opens with the selected step at its top (or as high as it can go); only the steps scroll, the header stays lined up with the rail.
