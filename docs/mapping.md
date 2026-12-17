# Mappings: how a workspace reads its tasks

The board needs tasks with an id, a title and a status (`todo`, `in-progress`, `in-review`, `done`, `dropped`), and optionally steps with the same fields. A workspace reads them from its folder in one of three ways:

- **Task folders:** one folder per task, `plan.md` (or `spec.md`, `README.md`) with YAML frontmatter, steps in `subtasks/`. The older bold lines (`**Status:** [x] done`) are read too. This is the second brain's format, in spec section 7.
- **Projects with a README:** one folder per project, its status on a `**Status:**` line of its README, as free text. The card shows the text, and the board status comes from keywords. See task 3.3.
- **A mapping**, written for one repo, usually by a mapping thread. It is kept in the app's store, never in the repo.

## The mapping

A JSON object. The type is `TaskMapping` in `src/shared/types.ts`; what a mapping thread is told is in `src/renderer/src/mapping-guide.ts`.

| Key             | Meaning                                                                                                                                                                                                                            |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`       | Always `1`.                                                                                                                                                                                                                        |
| `root`          | The folder holding the tasks, relative to the workspace folder (`.` for the folder itself).                                                                                                                                        |
| `unit`          | `folder`: each task is a folder. `file`: each task is one Markdown file.                                                                                                                                                           |
| `match`         | A glob, relative to `root`, choosing the task folders or files. `*` is one level, `**/` crosses folders, `{a,b}` is one or the other.                                                                                              |
| `entry`         | Folder tasks only: the entry files to try, in order.                                                                                                                                                                               |
| `subtasks`      | Folder tasks only, optional: a glob, relative to the task folder, choosing its step files.                                                                                                                                         |
| `fields`        | Where `id`, `title` and `status` are read, each optional: `{"from": "frontmatter", "key": "…"}`, `{"from": "line", "pattern": "…"}` (first matching line, first group), `{"from": "heading"}`, `{"from": "name", "pattern": "…"}`. |
| `subtaskFields` | The same for steps. Without it, steps are read like tasks.                                                                                                                                                                         |
| `statuses`      | Rules from a written status to a board status, tried in order, case ignored: `{"match": "^done$", "status": "done"}`. A value that already is a board status needs no rule; anything else is `unknown`.                            |

Without an id or a title, the name is used. Without a status, a folder task follows its steps.

Patterns run one line at a time, on the first 500 characters of each line, with V8's linear-time engine: whatever a pattern holds, it cannot freeze the app. That engine has no back-references (`\1`) or lookarounds (`(?=…)`), so a pattern using them is refused, as is one longer than 200 characters.

## Example: Keepkin

Written by a mapping thread on 2026-12-16. It finds 96 tasks:

```json
{
  "version": 1,
  "root": "docs/tasks",
  "unit": "file",
  "match": "**/T*.md",
  "fields": {
    "id": { "from": "name", "pattern": "^(T\\d+[a-z]?)" },
    "title": { "from": "line", "pattern": "^#\\s+T\\w+:\\s*(.+)$" },
    "status": { "from": "line", "pattern": "^>\\s*Status:\\s*(.+)$" }
  },
  "statuses": [
    { "match": "^(done|complete)", "status": "done" },
    { "match": "^in[ -]progress", "status": "in-progress" },
    { "match": "^(todo|not started)", "status": "todo" }
  ]
}
```

## Before it is kept

`checkMapping` says in plain words what is wrong with a mapping. `previewMapping` shows what it finds: how many tasks, per status, and the first ones. The window shows that preview and keeps nothing until "Create the workspace" or "Use it".
