// Checks on what the window sends. The window shows Claude output and Markdown
// files, so the main process does not trust it to have checked anything.

import { isAbsolute } from 'node:path'
import {
  PLAIN_SEARCH,
  type ApprovalDecision,
  type ImageAttachment,
  type ImportSessionRequest,
  type MappingChoice,
  type NewThreadRequest,
  type PermissionModeName,
  type SearchOptions,
  type StartThreadOptions,
  type WorkspaceLayout
} from '../shared/types'
import { checkMapping } from './tasks/mapping'

const MODES: readonly string[] = [
  'default',
  'acceptEdits',
  'bypassPermissions',
  'plan',
  'dontAsk',
  'auto'
] satisfies PermissionModeName[]
const MAX_TITLE = 200

/** Throws a message fit to show to the user when a thread cannot be started as asked. */
export function checkStartOptions(options: unknown): StartThreadOptions {
  const asked = (options ?? {}) as Record<string, unknown>
  const { cwd, title, resume, permissionMode } = asked
  if (typeof cwd !== 'string' || !isAbsolute(cwd.trim())) {
    throw new Error('Choose a folder for the thread, as a full path.')
  }
  if (resume !== undefined && (typeof resume !== 'string' || !resume)) {
    throw new Error('The session to continue could not be read.')
  }
  if (
    permissionMode !== undefined &&
    (typeof permissionMode !== 'string' || !MODES.includes(permissionMode))
  ) {
    throw new Error('This permission mode is not known.')
  }
  return {
    cwd: cwd.trim(),
    title: checkTitle(title),
    resume,
    permissionMode: permissionMode as PermissionModeName | undefined
  }
}

const IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
export const MAX_IMAGES = 5
/** About 5 MB of image, counted in base64 characters. */
export const MAX_IMAGE_BASE64 = 7_000_000

/** Throws a message fit to show to the user when the images of a message cannot be sent. */
export function checkImages(images: unknown): ImageAttachment[] {
  if (images === undefined) return []
  if (!Array.isArray(images)) throw new Error('The images of this message could not be read.')
  if (images.length > MAX_IMAGES) throw new Error(`At most ${MAX_IMAGES} images per message.`)
  for (const image of images as Partial<ImageAttachment>[]) {
    if (typeof image?.mediaType !== 'string' || typeof image.base64 !== 'string') {
      throw new Error('The images of this message could not be read.')
    }
    if (!IMAGE_TYPES.includes(image.mediaType)) {
      throw new Error(`Images of type ${image.mediaType} cannot be sent.`)
    }
    if (image.base64.length > MAX_IMAGE_BASE64) throw new Error('An image is larger than 5 MB.')
  }
  return images as ImageAttachment[]
}

/** Claude asks at most four questions at once. */
const MAX_ANSWERS = 4
const MAX_ANSWER_LENGTH = 4000

/** Throws a message fit to show to the user when an answer to an approval cannot be used. */
export function checkDecision(decision: unknown): ApprovalDecision {
  const given = (decision ?? {}) as Record<string, unknown>
  if (typeof given.allow !== 'boolean') throw new Error('This answer could not be read.')
  if (!given.allow) {
    if (given.message === undefined) return { allow: false }
    if (typeof given.message !== 'string') throw new Error('This answer could not be read.')
    return { allow: false, message: given.message.slice(0, MAX_ANSWER_LENGTH) }
  }
  if (given.mode !== undefined && (typeof given.mode !== 'string' || !MODES.includes(given.mode))) {
    throw new Error('This permission mode is not known.')
  }
  const mode = given.mode as PermissionModeName | undefined
  if (given.answers === undefined) return mode ? { allow: true, mode } : { allow: true }
  if (typeof given.answers !== 'object' || given.answers === null || Array.isArray(given.answers)) {
    throw new Error('These answers could not be read.')
  }
  const entries = Object.entries(given.answers)
  if (entries.length > MAX_ANSWERS) throw new Error('There are more answers than questions.')
  const answers: Record<string, string> = {}
  for (const [question, answer] of entries) {
    if (typeof answer !== 'string' || !answer.trim()) {
      throw new Error('An answer is empty or could not be read.')
    }
    answers[question] = answer.slice(0, MAX_ANSWER_LENGTH)
  }
  return mode ? { allow: true, answers, mode } : { allow: true, answers }
}

/** A short text the window names something by: a path, a file name. */
export function checkText(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 4096) {
    throw new Error('This request could not be read.')
  }
  return value
}

/** A folder as a full path, or null for none. */
export function checkFolder(value: unknown): string | null {
  if (value === null) return null
  const folder = checkText(value).trim()
  if (!isAbsolute(folder)) throw new Error('Give the folder as a full path.')
  return folder
}

/** The id of a task to link a thread to, or null for no task. */
export function checkTaskId(value: unknown): string | null {
  if (value === null) return null
  const id = checkText(value).trim()
  if (!id || id.length > 200) throw new Error('This task could not be read.')
  return id
}

/** A workspace id the window gives, which must be one of the workspaces that exist. */
export function checkWorkspace(value: unknown, known: readonly string[]): string {
  if (typeof value !== 'string' || !known.includes(value)) {
    throw new Error('This workspace does not exist.')
  }
  return value
}

/** Throws a message fit to show to the user when a thread cannot be started as asked. */
export function checkNewThread(request: unknown, workspaces: readonly string[]): NewThreadRequest {
  const workspaceId = checkWorkspace(
    (request as { workspaceId?: unknown } | null)?.workspaceId,
    workspaces
  )
  const taskId = (request as { taskId?: unknown }).taskId
  const stepId = (request as { stepId?: unknown }).stepId
  const task = taskId === undefined ? null : checkTaskId(taskId)
  return {
    ...checkStartOptions(request),
    workspaceId,
    taskId: task,
    stepId: task === null || stepId === undefined ? null : checkTaskId(stepId)
  }
}

/** Throws a message fit to show to the user when a past session cannot be imported as asked. */
export function checkImport(request: unknown, workspaces: readonly string[]): ImportSessionRequest {
  const given = (request ?? {}) as { [key: string]: unknown }
  const workspaceId = checkWorkspace(given.workspaceId, workspaces)
  const [sessionId] = checkSessionIds([given.sessionId])
  const dir = given.dir === undefined || given.dir === '' ? null : checkFolder(given.dir)
  return {
    sessionId,
    workspaceId,
    ...(dir ? { dir } : {}),
    taskId: given.taskId === undefined ? null : checkTaskId(given.taskId)
  }
}

/** Session ids the window gives: a list of plain names, not too many. */
export function checkSessionIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 5000) {
    throw new Error('These sessions could not be read.')
  }
  return value.map((id) => {
    // A session id names a file of Claude Code: nothing in it may walk to another folder.
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(id)) {
      throw new Error('This session could not be read.')
    }
    return id
  })
}

/** A position in a session's past messages. */
export function checkPosition(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new Error('This place in the conversation could not be read.')
  }
  return value
}

/** A colour as the window sends it: "#" and six hex digits, or null for the task's default. */
export function checkColor(value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) {
    throw new Error('This colour could not be read.')
  }
  return value.toLowerCase()
}

/**
 * The link pattern of a workspace's tickets: a web address with `{id}` where
 * the ticket id goes. Empty clears it.
 */
export function checkTicketUrl(value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== 'string') throw new Error('The ticket link could not be read.')
  const pattern = value.trim()
  if (!pattern) return null
  if (pattern.length > 500) throw new Error('The ticket link is too long.')
  if (!/^https:\/\/[^\s]+$/.test(pattern))
    throw new Error('The ticket link must be a web address starting with https://.')
  if (!pattern.includes('{id}')) throw new Error('Put {id} in the link where the ticket id goes.')
  return pattern
}

/** The name of a thread: trimmed, and cut when it is far too long. */
export function checkTitle(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('The thread needs a name.')
  return value.trim().replace(/\s+/g, ' ').slice(0, MAX_TITLE)
}

/** Search options from the window: anything missing or odd reads as the plain search. */
export function checkSearchOptions(value: unknown): SearchOptions {
  if (typeof value !== 'object' || value === null) return PLAIN_SEARCH
  const given = value as Record<string, unknown>
  const flag = (key: string): boolean => given[key] === true
  const field = (key: string): string =>
    typeof given[key] === 'string' ? (given[key] as string).slice(0, 1000) : ''
  return {
    matchCase: flag('matchCase'),
    wholeWord: flag('wholeWord'),
    regex: flag('regex'),
    include: field('include'),
    exclude: field('exclude')
  }
}

/** The name of a workspace: trimmed, not empty, not too long. */
export function checkWorkspaceName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('The workspace needs a name.')
  const name = value.trim().replace(/\s+/g, ' ')
  if (name.length > 60) throw new Error('Keep the workspace name under 60 characters.')
  return name
}

/** How a workspace reads its tasks: one of the two kinds the app knows, or a mapping that checks out. */
export function checkMappingChoice(value: unknown): MappingChoice {
  if (value === 'contract' || value === 'projects') return value
  const { mapping, errors } = checkMapping(value)
  if (!mapping) throw new Error(`The mapping cannot be used: ${errors.join(' ')}`)
  return mapping
}

/** A layout from the window, kept to the shape the app reads back; anything else is dropped. */
export function checkLayout(value: unknown): WorkspaceLayout {
  if (typeof value !== 'object' || value === null) return {}
  const given = value as Record<string, unknown>
  const texts = (list: unknown, max: number): string[] =>
    Array.isArray(list)
      ? list.filter((e): e is string => typeof e === 'string' && isAbsolute(e)).slice(0, max)
      : []
  const layout: WorkspaceLayout = {}
  const files = given.files as Record<string, unknown> | undefined
  if (files && typeof files === 'object') {
    layout.files = {
      root: typeof files.root === 'string' && isAbsolute(files.root) ? files.root : undefined,
      tabs: texts(files.tabs, 50),
      active:
        typeof files.active === 'string' && isAbsolute(files.active) ? files.active : undefined,
      expanded: texts(files.expanded, 200)
    }
  }
  const terminals = given.terminals as Record<string, unknown> | undefined
  if (terminals && typeof terminals === 'object') {
    layout.terminals = {
      cwds: texts(terminals.cwds, 20),
      active: Number.isInteger(terminals.active) ? (terminals.active as number) : 0,
      open: terminals.open === true
    }
  }
  const byThread = given.threadTerminals as Record<string, unknown> | undefined
  if (byThread && typeof byThread === 'object') {
    layout.threadTerminals = {}
    for (const [threadId, entry] of Object.entries(byThread).slice(0, 200)) {
      const one = entry as Record<string, unknown> | null
      if (!one || typeof one !== 'object') continue
      layout.threadTerminals[threadId] = { cwds: texts(one.cwds, 20), open: one.open === true }
    }
  }
  return layout
}
