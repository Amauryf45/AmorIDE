import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { launch, type AppWindow } from './window'

let w: AppWindow

beforeAll(async () => {
  w = await launch()
})

afterAll(async () => {
  await w?.app.close()
})

// Every test gets its own thread. Earlier threads stay in the list, as in real use.
beforeEach(async () => {
  await w.newThread()
})

describe('a conversation', () => {
  it('shows the reply and goes back to idle', async () => {
    await w.send('hello there')
    await w.page.getByText('You said: hello there').waitFor()
    await w.waitForState('idle')
    expect(await w.messages()).toContain('hello there')
    expect(await w.messages()).toMatch(/Done in \d+\.\d s/)
  })

  it('shows what failed when the backend fails', async () => {
    await w.send('scenario: failure')
    await w.waitForState('error')
    expect(await w.messages()).toContain('The fake backend failed on purpose.')
  })
})

describe('an approval (T2)', () => {
  it('shows the tool and its input in under a second, and continues on Allow', async () => {
    const sent = Date.now()
    await w.send('scenario: approval')
    const card = w.page.getByTestId('approval')
    await card.waitFor()
    await w.waitForState('waiting')
    expect(Date.now() - sent).toBeLessThan(1000)
    expect(await card.innerText()).toContain('Claude wants to write hello.txt')
    expect(await card.innerText()).toContain('hello.txt')

    await w.page.getByTestId('allow').click()
    await w.page.getByText('I wrote hello.txt.').waitFor()
    await w.waitForState('idle')
    expect(await card.count()).toBe(0)
  })

  it('tells Claude on Deny', async () => {
    await w.send('scenario: approval')
    await w.page.getByTestId('deny').click()
    await w.page.getByText('I did not write the file.').waitFor()
    await w.waitForState('idle')
    expect(await w.page.getByTestId('approval').count()).toBe(0)
  })

  it('is not asked once the permission mode allows edits (P3)', async () => {
    await w.send('hello')
    await w.waitForState('idle')
    await w.page.getByTestId('mode-select').selectOption('acceptEdits')
    await w.send('scenario: approval')
    await w.page.getByText('I wrote hello.txt.').waitFor()
    expect(await w.page.getByTestId('approval').count()).toBe(0)

    // The mode chosen last is where a new thread starts.
    await w.newThread()
    expect(await w.page.getByTestId('mode-select').inputValue()).toBe('acceptEdits')
    // Back to asking first, for the tests after this one.
    await w.page.getByTestId('mode-select').selectOption('default')
  })
})

describe('the model of a thread', () => {
  it("offers Claude Code's models and runs the next turn on the one chosen", async () => {
    await w.send('hello')
    await w.waitForState('idle')
    const select = w.page.getByTestId('model-select')
    await select.waitFor()
    expect(await select.inputValue()).toBe('')
    expect(await select.locator('option').allInnerTexts()).toEqual([
      'From your settings (fake-model)',
      'Default (recommended)',
      'Fake Large',
      'Fake Small'
    ])
    await select.selectOption('fake-small')
    await w.send('hello again')
    await w.waitForState('idle')
    await expect.poll(() => select.getAttribute('title')).toBe('Running on fake-small')
    expect(await select.inputValue()).toBe('fake-small')
  })
})

describe('Stop (T5)', () => {
  it('ends the turn in under two seconds and says who stopped it', async () => {
    await w.send('scenario: long')
    await w.page.getByText('Line 20 of a long answer.').waitFor()

    const clicked = Date.now()
    await w.page.getByTestId('stop').click()
    await w.waitForState('idle')
    expect(Date.now() - clicked).toBeLessThan(2000)

    expect(await w.messages()).toContain('You stopped this turn.')
    expect(await w.messages()).not.toContain('The turn ended early')
    expect(await w.page.getByTestId('stop').count()).toBe(0)
  })

  it('keeps the header and the message box on screen on a long thread', async () => {
    await w.send('scenario: long')
    await w.page.getByText('Line 60 of a long answer.').waitFor()
    await w.page.getByTestId('stop').click()
    await w.waitForState('idle')

    const view = await w.page.evaluate(() => ({
      window: window.innerHeight,
      page: document.documentElement.scrollHeight,
      header: document.querySelector('[data-testid="header"]')!.getBoundingClientRect().top,
      composer: document.querySelector('[data-testid="composer"]')!.getBoundingClientRect().bottom
    }))
    expect(view.page).toBeLessThanOrEqual(view.window)
    expect(view.header).toBeGreaterThanOrEqual(0)
    expect(view.composer).toBeLessThanOrEqual(view.window)
  })
})

describe('the message I scrolled past', () => {
  it('stays pinned at the top, and takes me back to it on a click', async () => {
    await w.send('scenario: long')
    await w.page.getByText('Line 60 of a long answer.').waitFor()
    await w.page.getByTestId('stop').click()
    await w.waitForState('idle')
    const scrollTo = (where: 'top' | 'middle'): Promise<void> =>
      w.page.getByTestId('messages').evaluate((el, at) => {
        el.scrollTop = at === 'top' ? 0 : el.scrollHeight / 2
        el.dispatchEvent(new Event('scroll'))
      }, where)

    // Still on screen: nothing is pinned.
    await scrollTo('top')
    expect(await w.page.getByTestId('pinned-prompt').count()).toBe(0)

    // Scrolled out at the top: it is pinned.
    await scrollTo('middle')
    const pinned = w.page.getByTestId('pinned-prompt')
    await pinned.waitFor()
    expect(await pinned.innerText()).toContain('scenario: long')

    // A click scrolls back to it, and the pin goes.
    await pinned.click()
    await pinned.waitFor({ state: 'detached' })
    expect(await w.page.getByTestId('messages').evaluate((el) => el.scrollTop)).toBeLessThan(200)
  })
})

describe('a code block', () => {
  it('has a Copy button at the top of what shows of it, which copies the whole block', async () => {
    await w.send('scenario: code')
    await w.page.getByText('That is all.').waitFor()
    await w.waitForState('idle')
    const copy = w.page.getByTestId('copy-code')
    // Scrolled into the middle of the block: the button stays at the top of the view.
    const gap = await w.page.getByTestId('messages').evaluate((el) => {
      const block = el.querySelector('.code-block')!
      el.scrollTop += block.getBoundingClientRect().top - el.getBoundingClientRect().top + 600
      el.dispatchEvent(new Event('scroll'))
      const button = el.querySelector('[data-testid="copy-code"]')!
      return button.getBoundingClientRect().top - el.getBoundingClientRect().top
    })
    expect(gap).toBeGreaterThanOrEqual(0)
    // Below the pinned message, never under it.
    const pin = await w.page.getByTestId('pinned-prompt').boundingBox()
    const button = (await copy.boundingBox())!
    if (pin) expect(button.y).toBeGreaterThanOrEqual(pin.y + pin.height)
    expect(gap).toBeLessThan(120)

    await copy.click()
    await expect.poll(() => copy.innerText()).toBe('Copied')
    const copied = await w.app.evaluate(({ clipboard }) => clipboard.readText())
    expect(copied.split('\n')).toHaveLength(120)
    expect(copied.startsWith('print("line 1")')).toBe(true)
  })
})

describe('subagents and background commands (P6)', () => {
  const cards = (): ReturnType<AppWindow['page']['locator']> => w.page.getByTestId('task-card')

  it('shows each one in the panel, through "Background work", to the final reply', async () => {
    await w.send('scenario: subagents')
    await w.waitForState('background')
    expect(await cards().count()).toBe(3)
    expect(await w.page.getByTestId('tasks').innerText()).toContain('Count the files')

    await w.page.getByText('ALL DONE').waitFor()
    await w.waitForState('idle')
    const statuses = await cards().evaluateAll((all) =>
      all.map((c) => c.getAttribute('data-status'))
    )
    expect(statuses).toEqual(['completed', 'completed', 'completed'])
    // The command a subagent started sits inside that subagent's card.
    expect(await w.page.locator('.task-children [data-testid="task-card"]').count()).toBe(1)
    // What a subagent did is in its card, not in the conversation.
    expect(await w.page.locator('.task-steps').count()).toBe(1)
    expect(await w.messages()).not.toContain('Subagent ·')
  })

  it("shows Claude's todo list beside the conversation, as it changes (2.11)", async () => {
    await w.send('scenario: todos')
    await w.page.getByText('One done, two to go.').waitFor()
    const todos = w.page.getByTestId('todo')
    expect(await todos.evaluateAll((all) => all.map((t) => t.getAttribute('data-status')))).toEqual(
      ['completed', 'in_progress', 'pending']
    )
    expect(await todos.nth(1).innerText()).toContain('Doing: write the summary')
    expect(await w.page.getByTestId('todos').innerText()).toContain('1 of 3 done')
    // The list is beside the conversation, not a tool call in it.
    expect(await w.messages()).not.toContain('TodoWrite')
  })

  it('stops one subagent from its card', async () => {
    await w.send('scenario: slow subagent')
    await w.waitForState('background')
    await cards().locator('.task-stop').click()
    await w.page.getByText('The subagent was stopped.').waitFor()
    await w.waitForState('idle')
    expect(await cards().getAttribute('data-status')).toBe('stopped')
  })
})

describe('a past session (T3)', () => {
  it('is listed in the new-thread form, and resumes with its history above the new messages', async () => {
    await w.page.keyboard.press('Meta+n')
    await w.page.getByTestId('past-sessions').click()
    await w.page.getByTestId('show-sessions').click()
    await w.page.getByTestId('session-row').click()
    await w.page.getByText('Resumed here.').waitFor()

    const text = await w.messages()
    expect(text).toContain('What is in this picture?')
    expect(text).toContain('1 image sent with this message')
    expect(text).toContain('A red square.')
    expect(text).toContain('You stopped this turn.')

    await w.send('still there?')
    await w.page.getByText('You said: still there?').waitFor()
    const after = await w.messages()
    expect(after.indexOf('Resumed here.')).toBeLessThan(after.indexOf('You said: still there?'))
  })
})

describe('the "/" menu (P5)', () => {
  const options = (): ReturnType<AppWindow['page']['locator']> => w.page.getByTestId('slash-option')

  it('lists commands before any message, filters, and completes the name', async () => {
    await w.input.pressSequentially('/')
    await options().first().waitFor()
    expect(await options().count()).toBe(4)

    await w.input.pressSequentially('hel')
    expect(await options().count()).toBe(1)
    await w.input.press('Enter')
    expect(await w.input.inputValue()).toBe('/hello-probe ')
    expect(await w.page.getByTestId('slash-menu').count()).toBe(0)
    expect(await w.page.locator('.turn-user').count()).toBe(0)
  })

  it('sends a name typed in full, and closes on Esc without losing the text', async () => {
    await w.input.pressSequentially('/rev')
    await options().first().waitFor()
    await w.input.press('Escape')
    expect(await w.page.getByTestId('slash-menu').count()).toBe(0)
    expect(await w.input.inputValue()).toBe('/rev')

    await w.input.pressSequentially('iew')
    await w.input.press('Enter')
    await w.page.getByText('You said: /review').waitFor()
  })
})

describe('a pasted image (P4)', () => {
  it('shows before sending, goes with the message, and is cleared after', async () => {
    await w.page.evaluate(() => {
      // The smallest PNG there is: one transparent pixel.
      const base64 =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABh6FO1AAAAABJRU5ErkJggg=='
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
      const data = new DataTransfer()
      data.items.add(new File([bytes], 'pixel.png', { type: 'image/png' }))
      const box = document.querySelector('[data-testid="composer-input"]') as HTMLTextAreaElement
      box.focus()
      box.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
      )
    })
    await w.page.getByTestId('attachments').locator('img').waitFor()

    await w.send('look at this')
    await w.page.getByText('You said: look at this I see 1 image.').waitFor()
    expect(await w.page.locator('.turn-images img').count()).toBe(1)
    expect(await w.page.getByTestId('attachments').count()).toBe(0)
  })
})

describe('a question from Claude (P1)', () => {
  const questions = (): ReturnType<AppWindow['page']['getByTestId']> =>
    w.page.getByTestId('question')

  it('shows the options, and sends back one choice and several choices', async () => {
    await w.send('scenario: question')
    await w.page.getByTestId('question-card').waitFor()
    expect(await w.state()).toBe('waiting')
    expect(await questions().count()).toBe(2)
    expect(await questions().first().innerText()).toContain('Which drink should I order?')
    expect(await questions().first().innerText()).toContain('Black, no sugar.')

    // Nothing can be sent until every question has an answer.
    const sendAnswers = w.page.getByTestId('answer-send')
    expect(await sendAnswers.isDisabled()).toBe(true)
    await questions().first().getByText('Coffee').click()
    expect(await sendAnswers.isDisabled()).toBe(true)
    await questions().nth(1).getByText('Napkin').click()
    await questions().nth(1).getByText('Sugar').click()
    await sendAnswers.click()

    await w.page.getByText('Drink: Coffee. Extras: Sugar, Napkin.').waitFor()
    await w.waitForState('idle')
    expect(await w.page.getByTestId('question-card').count()).toBe(0)
  })

  it('sends back my own words', async () => {
    await w.send('scenario: question')
    await w.page.getByTestId('question-card').waitFor()
    await questions().first().getByPlaceholder('Write your own answer').fill('Water')
    await questions().nth(1).getByText('Biscuit').click()
    await questions().nth(1).getByPlaceholder('Write your own answer').fill('a spoon')
    await w.page.getByTestId('answer-send').click()
    await w.page.getByText('Drink: Water. Extras: Biscuit, a spoon.').waitFor()
  })

  it('shows the preview of the option I point at, to compare before choosing', async () => {
    await w.send('scenario: preview')
    await w.page.getByTestId('question-card').waitFor()
    const preview = w.page.getByTestId('option-preview')
    // Before anything is pointed at: the first option that has a preview.
    expect(await preview.innerText()).toContain('| list | detail   |')

    await questions().first().getByText('Stacked').hover()
    await expect.poll(() => preview.innerText()).toContain('| detail   |\n+----------+')
    expect(await preview.locator('pre').count()).toBe(1)

    await questions().first().getByText('You choose').hover()
    await expect.poll(() => preview.innerText()).toContain('Nothing to preview for this option.')

    await questions().first().getByText('Stacked').click()
    await w.page.getByTestId('answer-send').click()
    await w.page.getByText('Layout: Stacked.').waitFor()
  })

  it('tells Claude when I skip', async () => {
    await w.send('scenario: question')
    await w.page.getByTestId('answer-skip').click()
    await w.page.getByText('No answer came. I was told: The user chose not to answer.').waitFor()
    await w.waitForState('idle')
  })
})

describe('a plan proposed in plan mode (P2)', () => {
  it('shows the plan rendered, and approving it ends plan mode', async () => {
    await w.send('hello')
    await w.waitForState('idle')
    await w.page.getByTestId('mode-select').selectOption('plan')
    await w.send('scenario: plan')

    const card = w.page.getByTestId('plan-card')
    await card.waitFor()
    expect(await w.state()).toBe('waiting')
    // Rendered: a heading, a list and bold text, not the Markdown source.
    const body = w.page.getByTestId('plan-body')
    expect(await body.locator('h2').innerText()).toBe('Say hi in a file')
    expect(await body.locator('ol > li').count()).toBe(2)
    expect(await body.locator('strong').innerText()).toBe('hi')
    expect(await body.innerText()).not.toContain('##')
    expect(await card.innerText()).toContain('.claude/plans/say-hi.md')

    await w.page.getByTestId('plan-approve').click()
    await w.page.getByText('The plan is approved. I start now.').waitFor()
    await w.waitForState('idle')
    expect(await w.page.getByTestId('mode-select').inputValue()).toBe('default')
  })

  it('goes on in the mode chosen with the approval, offering first the one before plan mode', async () => {
    await w.send('hello')
    await w.waitForState('idle')
    await w.page.getByTestId('mode-select').selectOption('acceptEdits')
    await w.page.getByTestId('mode-select').selectOption('plan')
    await w.send('scenario: plan')
    await w.page.getByTestId('plan-card').waitFor()

    const then = w.page.getByTestId('plan-mode')
    expect(await then.inputValue()).toBe('acceptEdits')
    // Plan mode itself is not a way to go on.
    expect(await then.locator('option').allInnerTexts()).toEqual([
      'Ask before acting',
      'Edit files without asking',
      'Auto'
    ])
    await w.page.getByTestId('plan-approve').click()
    await w.page.getByText('The plan is approved. I start now.').waitFor()
    await w.waitForState('idle')
    expect(await w.page.getByTestId('mode-select').inputValue()).toBe('acceptEdits')

    // The mode is real, not only shown: an edit goes through without a card.
    await w.send('scenario: approval')
    await w.page.getByText('I wrote hello.txt.').waitFor()
    expect(await w.page.getByTestId('approval').count()).toBe(0)
    // Back to asking first, for the tests after this one.
    await w.page.getByTestId('mode-select').selectOption('default')
  })

  it('sends the plan back with what should change', async () => {
    await w.send('scenario: plan')
    await w.page.getByTestId('plan-card').waitFor()
    await w.page.getByTestId('plan-feedback').fill('Use a .md file.')
    // With a change written, approving as it is makes no sense.
    expect(await w.page.getByTestId('plan-approve').isDisabled()).toBe(true)
    await w.page.getByTestId('plan-reject').click()
    await w.page
      .getByText(
        'I was told: The user did not approve the plan and asks for this change: Use a .md file.'
      )
      .waitFor()
    await w.waitForState('idle')
  })
})

describe('the message box', () => {
  it('keeps what is written in each thread apart, and gives it back when I come back', async () => {
    // By thread id: the dock reorders as threads are used.
    const rowOf = async (): Promise<ReturnType<typeof w.page.locator>> => {
      const id = await w.page.getByTestId('thread-window').getAttribute('data-thread-id')
      return w.page.locator(`[data-testid="thread-row"][data-thread-id="${id}"]`)
    }
    await w.newThread()
    await w.input.fill('half a thought for the first thread')
    const first = await rowOf()

    await w.newThread()
    expect(await w.input.inputValue()).toBe('')
    await w.input.fill('for the second')
    const second = await rowOf()

    await w.closeWindow()
    await first.click()
    expect(await w.input.inputValue()).toBe('half a thought for the first thread')
    await w.closeWindow()
    await second.click()
    expect(await w.input.inputValue()).toBe('for the second')

    // Sent from the second thread, the text of the first one stays where it was.
    await w.input.press('Enter')
    await w.page.getByText('You said: for the second').waitFor()
    expect(await w.input.inputValue()).toBe('')
    await w.closeWindow()
    await first.click()
    expect(await w.input.inputValue()).toBe('half a thought for the first thread')
    expect(await w.messages()).not.toContain('for the second')
  })
})

describe('the thread window', () => {
  it('closes on Esc, and the thread goes on behind it', async () => {
    await w.send('scenario: long')
    await w.page.getByText('Line 5 of a long answer.').waitFor()
    await w.page.keyboard.press('Escape')
    await w.page.getByTestId('thread-window').waitFor({ state: 'detached' })
    // Still working, as the dock says.
    const row = w.page.getByTestId('thread-row').first()
    expect(await row.getAttribute('data-state')).toBe('running')
    await row.click()
    await w.page.getByTestId('stop').click()
    await w.waitForState('idle')
  })

  it('marks an answer that came while it was closed, until I open it', async () => {
    // The subagents report after the turn: that answer comes with the window closed.
    await w.send('scenario: subagents')
    await w.waitForState('background')
    await w.page.keyboard.press('Escape')
    await w.page.getByTestId('thread-window').waitFor({ state: 'detached' })
    const row = w.page.locator('[data-testid="thread-row"][data-unread="true"]')
    await row.waitFor({ timeout: 5000 })
    expect(await row.getByTestId('new-reply').innerText()).toBe('New reply')
    await row.click()
    await w.page.getByText('ALL DONE').waitFor()
    await w.closeWindow()
    expect(await w.page.locator('[data-testid="thread-row"][data-unread="true"]').count()).toBe(0)
  })

  it('stops the turn on ⌘., in under two seconds (T5)', async () => {
    await w.send('scenario: long')
    await w.page.getByText('Line 10 of a long answer.').waitFor()
    const pressed = Date.now()
    await w.page.keyboard.press('Meta+.')
    await w.waitForState('idle')
    expect(Date.now() - pressed).toBeLessThan(2000)
    expect(await w.messages()).toContain('You stopped this turn.')
  })

  it('allows on ⌘↵ and denies on ⌘⌫, while the message box is empty', async () => {
    await w.send('scenario: approval')
    await w.page.getByTestId('approval').waitFor()
    await w.page.keyboard.press('Meta+Enter')
    await w.page.getByText('I wrote hello.txt.').waitFor()
    await w.waitForState('idle')

    await w.send('scenario: approval')
    await w.page.getByTestId('approval').waitFor()
    // With text in the box, ⌘⌫ keeps its usual meaning and answers nothing.
    await w.input.fill('a note')
    await w.input.press('Meta+Backspace')
    expect(await w.page.getByTestId('approval').count()).toBe(1)
    await w.input.fill('')
    await w.input.press('Meta+Backspace')
    await w.page.getByText('I did not write the file.').waitFor()
    await w.waitForState('idle')
  })

  it('is found from the palette (⌘K) by a few letters of its name', async () => {
    await w.page.getByTestId('rename').click()
    await w.page.getByTestId('rename-input').fill('Palette target')
    await w.page.getByTestId('rename-input').press('Enter')
    await w.closeWindow()

    await w.page.keyboard.press('Meta+k')
    await w.page.getByTestId('palette-input').fill('palette targ')
    await w.page.getByTestId('palette-thread').first().waitFor()
    await w.page.keyboard.press('Enter')
    await w.page.getByTestId('thread-window').waitFor()
    expect(await w.page.getByTestId('rename').innerText()).toBe('Palette target')
  })
})
