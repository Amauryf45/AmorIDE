import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launch, type AppWindow } from './window'

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'tasks')
const folder = mkdtempSync(join(tmpdir(), 'amoride-links-'))
const tasksDir = join(folder, 'tasks')
cpSync(fixtures, tasksDir, { recursive: true })

let w: AppWindow
beforeAll(async () => {
  w = await launch()
  await w.page.getByTestId('tasks-folder-input').fill(tasksDir)
  await w.page.getByTestId('tasks-folder-use').click()
  await w.page.getByTestId('task-row').first().waitFor()
})
afterAll(async () => {
  await w?.app.close()
  rmSync(folder, { recursive: true, force: true })
})

const rows = (): ReturnType<AppWindow['page']['getByTestId']> => w.page.getByTestId('thread-row')

describe('creating a thread (T4)', () => {
  it('asks for a task or no task before it can start', async () => {
    await w.page.getByTestId('folder-input').fill('/work/demo')
    const start = w.page.getByTestId('new-thread')
    const choice = w.page.getByTestId('new-thread-task')
    expect(await start.isDisabled()).toBe(true)
    // Open tasks only, in the order of the board, after "no task".
    expect(await choice.locator('option:not([disabled])').allInnerTexts()).toEqual([
      'No task',
      'DEMO-102: Speed up the demo search',
      'Add a dark mode to the demo app',
      'A plan with broken frontmatter',
      'DEMO-104: An idea not planned yet',
      'DEMO-105-empty'
    ])

    await choice.selectOption('')
    expect(await start.isDisabled()).toBe(false)
    await start.click()
    await w.input.waitFor()
    expect(await rows().first().locator('.thread-title').innerText()).toBe('New thread in demo')
    expect(await w.page.getByTestId('task-link').inputValue()).toBe('')
    // The next thread is asked about again.
    expect(await start.isDisabled()).toBe(true)
  })

  it('names a thread after its task, and shows the link at once', async () => {
    await w.newThread('DEMO-101')
    expect(await w.page.getByTestId('rename').innerText()).toBe('Add a dark mode to the demo app')
    expect(await w.page.getByTestId('task-link').inputValue()).toBe('DEMO-101')

    await w.page.getByTestId('show-board').click()
    await w.page.getByTestId('task-row').filter({ hasText: 'Add a dark mode' }).click()
    expect(await w.page.getByTestId('task-thread').count()).toBe(1)
  })

  it('can be started from a task on the board, with only the folder left to choose', async () => {
    await w.page.getByTestId('task-row').filter({ hasText: 'Speed up the demo search' }).click()
    await w.page.getByTestId('start-on-task').click()
    expect(await w.page.getByTestId('new-thread-task').inputValue()).toBe('DEMO-102-legacy')
    expect(await w.page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe(
      'folder-input'
    )
    await w.page.getByTestId('folder-input').press('Enter')
    await w.input.waitFor()
    expect(await w.page.getByTestId('task-link').inputValue()).toBe('DEMO-102-legacy')
  })
})

describe('the thread list (T1)', () => {
  it('shows for each thread its name, its task, its state and when it last did something', async () => {
    // Renamed, so that the name and the task are two different things to show.
    await w.page.getByTestId('rename').click()
    await w.page.getByTestId('rename-input').fill('Index for the search')
    await w.page.getByTestId('rename-input').press('Enter')
    await w.send('hello')
    // The thread has a task: its first message asks whether Claude is told (see the end of this file).
    await w.page.getByTestId('task-note-no').click()
    await w.page.getByText('You said: hello').waitFor()
    await w.waitForState('idle')

    const row = rows().filter({ hasText: 'Index for the search' })
    expect(await row.count()).toBe(1)
    expect(await row.getByTestId('thread-row-task').innerText()).toBe(
      'DEMO-102: Speed up the demo search'
    )
    expect(await row.getAttribute('data-state')).toBe('idle')
    expect(await row.getByTestId('thread-row-ago').innerText()).toBe('now')
    // A thread named after its task does not say it twice.
    const named = rows().filter({ hasText: 'Add a dark mode to the demo app' })
    expect(await named.getByTestId('thread-row-task').count()).toBe(0)
  })

  it('keeps a rename when Enter is pressed, and drops it on Esc or when emptied', async () => {
    await w.page.getByTestId('rename').click()
    await w.page.getByTestId('rename-input').fill('Thrown away')
    await w.page.getByTestId('rename-input').press('Escape')
    expect(await w.page.getByTestId('rename').innerText()).toBe('Index for the search')

    await w.page.getByTestId('rename').click()
    await w.page.getByTestId('rename-input').fill('   ')
    await w.page.getByTestId('rename-input').press('Enter')
    expect(await w.page.getByTestId('rename').innerText()).toBe('Index for the search')
  })
})

describe('a task that appears later (T4)', () => {
  it('is offered to a thread whose name carries its id, and one click links it', async () => {
    await w.newThread()
    await w.page.getByTestId('rename').click()
    await w.page.getByTestId('rename-input').fill('DEMO-110 export')
    await w.page.getByTestId('rename-input').press('Enter')
    expect(await w.page.getByTestId('task-suggestion').count()).toBe(0)

    // The task is created on disk after the thread.
    mkdirSync(join(tasksDir, 'DEMO-110-export'))
    writeFileSync(
      join(tasksDir, 'DEMO-110-export', 'plan.md'),
      '---\nid: DEMO-110\ntitle: Export to a spreadsheet\nstatus: todo\n---\n'
    )
    const offer = w.page.getByTestId('task-suggestion')
    await offer.waitFor()
    expect(await offer.innerText()).toBe('Link to DEMO-110')

    await offer.click()
    await expect.poll(() => w.page.getByTestId('task-link').inputValue()).toBe('DEMO-110')
    expect(await w.page.getByTestId('task-suggestion').count()).toBe(0)
  })

  it('stops being offered once I say no', async () => {
    await w.page.getByTestId('task-link').selectOption('')
    // Unlinked, the thread is offered the task again.
    await w.page.getByTestId('task-suggestion').waitFor()
    await w.page.getByTestId('task-suggestion-decline').click()
    expect(await w.page.getByTestId('task-suggestion').count()).toBe(0)
    // The link can still be made by hand.
    await w.page.getByTestId('task-link').selectOption('DEMO-110')
    await expect.poll(() => w.page.getByTestId('task-link').inputValue()).toBe('DEMO-110')
  })
})

describe('telling Claude about the task of a thread (spec section 7)', () => {
  const question = (): ReturnType<AppWindow['page']['getByTestId']> =>
    w.page.getByTestId('task-note-question')
  const focused = (): Promise<string | null | undefined> =>
    w.page.evaluate(() => document.activeElement?.getAttribute('data-testid'))

  it('asks before the first message of a thread that has a task, and sends nothing until I answer', async () => {
    await w.newThread('DEMO-101')
    await w.send('first words')
    await question().waitFor()
    // What would be added is shown as it would be sent.
    const preview = (await w.page.getByTestId('task-note-preview').innerText()).split('\n')
    expect(preview[0]).toBe(
      'This thread is about the task "Add a dark mode to the demo app", id DEMO-101.'
    )
    expect(preview[1]).toMatch(/^Its files are in \/.*\/tasks\/DEMO-101-contract\.$/)
    expect(preview.slice(2)).toEqual(['Its plan is plan.md.', 'Its subtasks are in subtasks/.'])
    // The question has the focus, so that Enter answers yes. Nothing has left yet.
    expect(await focused()).toBe('task-note-yes')
    expect(await w.messages()).not.toContain('first words')

    // Esc goes back to the message, which is still there.
    await w.page.keyboard.press('Escape')
    expect(await question().count()).toBe(0)
    expect(await w.input.inputValue()).toBe('first words')
    expect(await focused()).toBe('composer-input')
    expect(await w.messages()).not.toContain('first words')
  })

  it('with yes, puts the note before my message, shows it apart, and does not ask again', async () => {
    await w.input.press('Enter')
    await question().waitFor()
    await w.page.keyboard.press('Enter')
    await w.page.getByTestId('messages').getByText('You said:').waitFor()
    await w.waitForState('idle')

    const note = w.page.getByTestId('task-note')
    expect(await note.count()).toBe(1)
    expect(await note.innerText()).toContain(
      'This thread is about the task "Add a dark mode to the demo app", id DEMO-101.'
    )
    // The fake backend repeats what it was sent: the note is there twice, once
    // above my message and once in the reply, so it did reach the backend.
    const shown = await w.messages()
    expect(shown.split('Its files are in').length - 1).toBe(2)
    expect(shown.indexOf('Its plan is plan.md.')).toBeLessThan(shown.indexOf('first words'))

    await w.send('second words')
    await w.page.getByText('You said: second words').waitFor()
    expect(await question().count()).toBe(0)
    expect(await note.count()).toBe(1)
  })

  it('with no, sends the message as I wrote it, and does not ask again either', async () => {
    await w.newThread('DEMO-101')
    await w.send('plain words')
    await question().waitFor()
    await w.page.getByTestId('task-note-no').click()
    await w.page.getByText('You said: plain words').waitFor()
    expect(await w.page.getByTestId('task-note').count()).toBe(0)
    expect(await focused()).toBe('composer-input')

    await w.send('more words')
    await w.page.getByText('You said: more words').waitFor()
    expect(await question().count()).toBe(0)
  })

  it('sends the note as a message of its own when my message is a command, and asks nothing without a task', async () => {
    await w.newThread('DEMO-101')
    // A command must stay at the very start of a message: nothing can go before it.
    await w.send('/demo now')
    await question().waitFor()
    expect(await question().innerText()).toContain(
      'This would be sent as a message of its own, before your command:'
    )
    await w.page.getByTestId('task-note-yes').click()
    // Two messages left, in this order: the note alone, then the command as I typed it.
    await w.page.getByText('You said: /demo now').waitFor()
    await w.waitForState('idle')
    const mine = await w.page.locator('.turn-user').allInnerTexts()
    expect(mine).toHaveLength(2)
    expect(mine[0]).toContain('This thread is about the task "Add a dark mode to the demo app"')
    // The note alone says that nothing is asked yet, or Claude would start on the task.
    expect(mine[0].split('\n').at(-1)).toBe('Nothing to do yet. My next message follows.')
    expect(mine[1]).toBe('/demo now')
    const shown = await w.messages()
    expect(shown.split('You said:').length - 1).toBe(2)
    expect(shown.indexOf('</task-note>')).toBeLessThan(shown.indexOf('You said: /demo now'))

    // With no, the command leaves alone.
    await w.newThread('DEMO-101')
    await w.send('/demo again')
    await question().waitFor()
    await w.page.getByTestId('task-note-no').click()
    await w.page.getByText('You said: /demo again').waitFor()
    expect(await w.page.locator('.turn-user').count()).toBe(1)
    expect(await w.page.getByTestId('task-note').count()).toBe(0)

    await w.newThread()
    await w.send('free words')
    await w.page.getByText('You said: free words').waitFor()
    expect(await question().count()).toBe(0)
  })

  it('asks again when the thread is linked to another task', async () => {
    // The thread without a task, linked after its first message.
    await w.page.getByTestId('task-link').selectOption('DEMO-110')
    await w.send('about the export')
    await question().waitFor()
    expect(await w.page.getByTestId('task-note-preview').innerText()).toContain(
      'This thread is about the task "Export to a spreadsheet", id DEMO-110.'
    )
    await w.page.getByTestId('task-note-yes').click()
    await w.page.getByTestId('task-note').waitFor()
    await w.page.getByTestId('messages').getByText('about the export').first().waitFor()
  })
})
