// What a mapping thread is told: the task contract the board needs, and the
// mapping that says how a repo's own files give it. Claude reads the repo and
// answers with the mapping; the app checks it and shows what it finds before
// any workspace is made. Nothing in the repo is written. docs/mapping.md
// describes the same mapping for people.

/** True when a JSON block of a reply looks like a mapping: worth a "Preview" button. */
export function looksLikeMapping(code: string): unknown {
  try {
    const value = JSON.parse(code) as unknown
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
    const given = value as Record<string, unknown>
    return given.version === 1 && 'unit' in given && 'match' in given ? value : undefined
  } catch {
    return undefined
  }
}

export function mappingPrompt(folder: string): string {
  return `Please map this repository (${folder}) for AmorIDE's task board. Read only: do not create, change or delete any file.

AmorIDE shows a board of tasks. Each task has an id, a title, a status (one of: todo, in-progress, in-review, done, dropped) and, optionally, steps (subtasks) with the same three fields; progress is done steps over all steps. Your job: find where this repo keeps its tasks (plans, specs, issues written as files, phase folders...) and write a mapping that tells the app how to read them.

The mapping is a JSON object:

- "version": 1
- "root": the folder holding the tasks, relative to the repository ("." for the repository itself).
- "unit": "folder" when each task is a folder (with an entry file and maybe step files), "file" when each task is one Markdown file.
- "match": a glob, relative to root, choosing the task folders or files. "*" is one level, "**/" crosses folders, "{a,b}" is one or the other. Examples: "*", "phase-*", "**/T*.md".
- "entry" (folder only): the entry files to try, in order, for example ["plan.md", "README.md"].
- "subtasks" (folder only, optional): a glob relative to the task folder choosing its step files, for example "subtasks/*.md" or "**/T*.md".
- "fields": where a task's fields are read, each optional:
  - {"from": "frontmatter", "key": "status"}: a key of the YAML frontmatter.
  - {"from": "line", "pattern": "^>\\\\s*Status:\\\\s*(\\\\S+)"}: the first line matching a regular expression (JavaScript syntax, tried on each line; no back-references or lookarounds, at most 200 characters); its first group in parentheses is the value.
  - {"from": "heading"}: the first "# Heading".
  - {"from": "name", "pattern": "^(T\\\\d+)"}: the file or folder name without .md; with a pattern, its first group.
  Without an id, the name is used; without a title, the name too; without a status, a folder task follows its steps.
- "subtaskFields" (optional): the same, for steps. Without it, steps are read like tasks.
- "statuses": rules turning the written status into a board status, tried in order, case ignored: [{"match": "^done$", "status": "done"}, {"match": "^(todo|open)$", "status": "todo"}]. A value that already is a board status needs no rule. Anything else shows as unknown.

Look at the repo first (its layout, a few task files, any templates), then answer with a short explanation of what you found, and the mapping as ONE fenced \`\`\`json block. Skip templates and examples (for example files starting with "_"). Prefer the simplest mapping that finds every real task. I will preview what it finds in the app before anything is kept.`
}
