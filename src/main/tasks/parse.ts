// Reads one task file. Pure: text in, fields out, no disk access.
//
// Two formats are understood:
// - the contract: a file that starts with YAML frontmatter (id, title, status...);
// - the older one, read-only: a heading and bold lines such as
//   "**Status:** [x] done" and "**Ticket:** DEMO-1".
//
// A file never makes this throw. What cannot be read becomes a "problem" on the
// result, so the board can show the task as it is and say what is wrong.

import { parse as parseYaml } from 'yaml'
import type { BoardStatus } from '../../shared/types'

export const CONTRACT_STATUSES: readonly BoardStatus[] = [
  'todo',
  'in-progress',
  'in-review',
  'done',
  'dropped'
]

export interface ParsedFile {
  format: 'contract' | 'legacy'
  id?: string
  title?: string
  /** Undefined when the file says nothing about it. */
  status?: BoardStatus
  created?: string
  updated?: string
  jira: string[]
  prs: string[]
  problems: string[]
}

interface Frontmatter {
  data: Record<string, unknown>
  body: string
  problem?: string
}

/** The frontmatter of a file, or undefined when it has none. */
export function splitFrontmatter(text: string): Frontmatter | undefined {
  // Some editors put an invisible mark (a BOM, code 0xFEFF) before the first character.
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0
  const lines = text.slice(start).split(/\r?\n/)
  if (lines[0]?.trim() !== '---') return undefined
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---')
  if (end === -1) {
    return { data: {}, body: text, problem: 'The frontmatter is opened with --- and never closed.' }
  }
  const body = lines.slice(end + 1).join('\n')
  try {
    const data: unknown = parseYaml(lines.slice(1, end).join('\n'))
    if (data === null || data === undefined) return { data: {}, body }
    if (typeof data !== 'object' || Array.isArray(data)) {
      return { data: {}, body, problem: 'The frontmatter is not a list of "key: value" lines.' }
    }
    return { data: data as Record<string, unknown>, body }
  } catch (error) {
    // The parser's message goes on with the offending lines: its first line is enough.
    const reason = (error instanceof Error ? error.message : String(error))
      .split('\n')[0]
      .replace(/[\s:]+$/, '')
    return { data: {}, body, problem: `The frontmatter is not valid YAML: ${reason}` }
  }
}

/** The first "# Heading" of a Markdown text. */
export function firstHeading(text: string): string | undefined {
  const match = /^#\s+(.+?)\s*#*\s*$/m.exec(text)
  return match?.[1].trim() || undefined
}

function text(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined
  if (typeof value === 'number') return String(value)
  // YAML can read 2026-01-15 as a date.
  if (value instanceof Date && !Number.isNaN(value.getTime()))
    return value.toISOString().slice(0, 10)
  return undefined
}

const URL = /https?:\/\/[^\s)>\]]+/g

/**
 * The tickets of an older "**Ticket:**" line: its web addresses when it has
 * some, else every ticket key in it ("A8-1, A8-2"), else the line as one ticket.
 */
function ticketsInLine(line: string | undefined): string[] {
  const value = line?.trim()
  if (!value) return []
  const links = value.match(URL)
  if (links) return [...new Set(links)]
  const keys = value.match(/[A-Z][A-Z0-9]+-\d+/g)
  return keys ? [...new Set(keys)] : [value]
}

/** The `jira` field: one ticket, or a list of them. */
function ticketsOf(value: unknown, problems: string[]): string[] {
  if (value === undefined || value === null) return []
  const tickets: string[] = []
  for (const entry of [value].flat()) {
    const ticket = text(entry)
    if (ticket) tickets.push(ticket)
    else problems.push('An entry of "jira" is not a ticket.')
  }
  return [...new Set(tickets)]
}

function parseContract(front: Frontmatter): ParsedFile {
  const { data } = front
  const problems = front.problem ? [front.problem] : []
  let status: BoardStatus | undefined
  const given = text(data.status)
  if (given !== undefined) {
    if ((CONTRACT_STATUSES as readonly string[]).includes(given)) status = given as BoardStatus
    else {
      status = 'unknown'
      problems.push(`The status "${given}" is not one of: ${CONTRACT_STATUSES.join(', ')}.`)
    }
  } else if (!front.problem) {
    status = 'unknown'
    problems.push('The frontmatter has no status.')
  }

  const prs: string[] = []
  const listed = data.prs === undefined || data.prs === null ? [] : [data.prs].flat()
  for (const entry of listed) {
    if (typeof entry === 'string' && /^https?:\/\/\S+$/.test(entry.trim())) prs.push(entry.trim())
    else problems.push('An entry of "prs" is not a web address.')
  }

  const id = text(data.id)
  // One broken frontmatter is one problem, not one per field it failed to give.
  if (id === undefined && !front.problem) problems.push('The frontmatter has no id.')

  return {
    format: 'contract',
    id,
    title: text(data.title) ?? firstHeading(front.body),
    status,
    created: text(data.created),
    updated: text(data.updated),
    jira: ticketsOf(data.jira, problems),
    prs,
    problems
  }
}

/**
 * The status written on an older "**Status:**" line. The box comes first
 * ([x] done, [~] in progress, [ ] to do, [-] cancelled), then the words can
 * say more: "[x] dropped" is dropped, "[~] in review" is in review.
 */
export function legacyStatus(line: string): BoardStatus {
  const box = /^\[(.)\]/.exec(line.trim())?.[1]
  const words = line.toLowerCase()
  if (/\b(dropped|cancell?ed|abandoned)\b/.test(words) || box === '-') return 'dropped'
  if (/\bin review\b/.test(words)) return 'in-review'
  if (box === 'x' || box === 'X') return 'done'
  if (box === '~') return 'in-progress'
  if (box === ' ') return 'todo'
  if (/\b(done|merged)\b/.test(words)) return 'done'
  if (/\bin progress\b/.test(words)) return 'in-progress'
  if (/\b(todo|to do|pending)\b/.test(words)) return 'todo'
  return 'unknown'
}

/**
 * The date of an older "**Updated:**" line. Such a line often goes on after
 * the date ("2026-01-20 (T1.2 done)"): only the date is kept, so that tasks
 * sort by it. A line with no date in it is kept as it is.
 */
function legacyDate(line: string | undefined): string | undefined {
  const value = line?.trim()
  if (!value) return undefined
  return /\d{4}-\d{2}-\d{2}/.exec(value)?.[0] ?? value
}

/** Bold lines are looked for at the top of the file only, where the header is. */
const HEADER_LINES = 30

function parseLegacy(content: string): ParsedFile {
  const fields = new Map<string, string>()
  for (const line of content.split(/\r?\n/).slice(0, HEADER_LINES)) {
    const match = /^\*\*([A-Za-z ]+):\*\*\s*(.*)$/.exec(line.trim())
    if (match && !fields.has(match[1].toLowerCase())) fields.set(match[1].toLowerCase(), match[2])
  }
  const statusLine = fields.get('status')
  return {
    format: 'legacy',
    title: firstHeading(content),
    status: statusLine === undefined ? undefined : legacyStatus(statusLine),
    created: legacyDate(fields.get('created')),
    updated: legacyDate(fields.get('updated')),
    jira: ticketsInLine(fields.get('ticket')),
    prs: (fields.get('pr') ?? '').match(URL) ?? [],
    problems: []
  }
}

/** Reads one task file, in whichever of the two formats it is written. */
export function parseTaskFile(content: string): ParsedFile {
  const front = splitFrontmatter(content)
  return front ? parseContract(front) : parseLegacy(content)
}

/** "t1.2a" from "t1.2a-split-the-walk.md": the id an older subtask has by its file name. */
export function idFromFileName(fileName: string): string | undefined {
  return /^(t\d+(?:\.\d+)?[a-z]?)(?=[-_.])/i.exec(fileName)?.[1].toLowerCase()
}
