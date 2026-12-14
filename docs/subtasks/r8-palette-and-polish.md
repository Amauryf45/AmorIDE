---
id: r8
title: Palette, shortcuts and polish
status: in-review
---

# R8 Palette, shortcuts and polish

**Milestone:** M1, redesign. **Size:** L.

## Goal

The keyboard layer and the last screens.

## Done when

- ⌘K palette with `cmdk`: tasks, threads and commands.
- Shortcuts shown on the buttons and wired: ⌘K, ⌘J, ⌘N, ⌘↵ allow, ⌘⌫ deny, ⌘. stop, Esc.
- Unsorted sessions in the new look.
- Dark mode and reduced motion checked; the real-Claude checks in `scripts/` updated.

## Where it stands

Done on 2026-12-14.

- ⌘K palette with cmdk: threads, open tasks, and commands (new thread, next that needs me, unsorted sessions, change the tasks folder, switch workspace).
- Shortcuts wired and shown: ⌘K, ⌘N, ⌘J, ⌘. (stop), ⌘↵ (allow) and ⌘⌫ (deny) while the message box is empty, Esc. With text in the box, ⌘⌫ keeps its usual meaning.
- Unsorted sessions in the new look, with a way back to the dashboard.
- Dark mode follows macOS from the same tokens; all motion stops under "reduce motion".
- Checked: `npm run check` (316 logic tests, 67 window tests, twice in a row); real Claude with `scripts/ui-check.mjs` (approval, layout, Stop in 88 ms, resume) and `scripts/ui-check-parity.mjs` (questions, previews, plans), about ten Claude calls; `scripts/ui-check-slash.mjs` without Claude. The check scripts follow the new window (new-thread form, thread menu).
