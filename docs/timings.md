# Timings (task 3.7)

The spec gave five times in brackets, as guesses. They were measured on 2026-12-16, on Amaury's Mac, five runs each. `tests/app/timings.test.ts` runs the window measurements again and fails when a target is missed.

## In the window, with the fake backend

These measure the app's own share: the click, the main process, the drawing.

| Criterion                                           | Target | Median | Worst  | Verdict                         |
| --------------------------------------------------- | ------ | ------ | ------ | ------------------------------- |
| W1: switch workspace                                | 300 ms | 15 ms  | 16 ms  | Kept                            |
| K4: a task file changes on disk, the board shows it | 2 s    | 222 ms | 225 ms | Kept                            |
| F2: search a folder (the test tasks)                | 1 s    | 299 ms | 308 ms | Kept, see below for large repos |
| T2: an approval shows its card                      | 1 s    | 44 ms  | 46 ms  | Kept                            |
| T5: Stop ends the turn                              | 2 s    | 29 ms  | 33 ms  | Kept                            |

- **K4:** most of the time is the 150 ms the app waits for the folder to go quiet, since an editor saves in several steps.
- **F2:** 200 ms of it is the pause after the last key before searching.
- **With real Claude:** T5 measured 55 to 82 ms in M0, over four runs. T2 adds Claude Code's own time to ask, which the app cannot change.

## Search on real repos (F2)

Search alone, without the 200 ms pause, measured through the app's file service:

| Repo            | Files  | A rare word   | A common word (stops at 500 lines) |
| --------------- | ------ | ------------- | ---------------------------------- |
| Second brain    | 887    | 220 to 240 ms | 110 ms                             |
| rate-repository | 2,086  | 420 to 530 ms | 170 ms                             |
| auto-glm        | 38,644 | 9.9 to 11.1 s | 1.5 s                              |

What was fixed:

- **Stop at 500 lines.** A common word took 60 s on auto-glm, because the app read every match before showing any. Now the search stops at 500 lines, which brought it to 1.5 s.
- **A newer search stops the older one,** so typing does not pile up searches.

What stays: a word with few matches in auto-glm takes about 10 s, because every file has to be read.

- **Listing** the files takes 0.2 s, but **opening all 38,000** takes about 9 s, whatever their size.
- **Other tools are no faster:** ripgrep, which VS Code's search uses, takes the same 8 to 10 s there.
- **On screen,** the window shows "Searching…" while it runs, and "Files to include" narrows it: `app/` alone takes 3.5 s.

Proposed for F2 (to confirm): "under 1 s on repos up to a few thousand files. On a repo the size of auto-glm, a common word under 2 s, and a rare one as long as reading the repo takes (about 10 s), with Searching shown and Files to include to narrow it."
