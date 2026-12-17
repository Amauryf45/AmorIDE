// The times the spec gives in brackets (3.7), measured five times each in the
// window with the fake backend, and printed. Each also holds its target, so a
// slowdown fails here. Real Claude adds its own time on top of T2 and T5:
// docs/timings.md has those numbers and the search on real repos.

import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launch, type AppWindow } from './window'

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'tasks')
const folder = mkdtempSync(join(tmpdir(), 'amoride-timings-'))
const tasksDir = join(folder, 'tasks')
cpSync(fixtures, tasksDir, { recursive: true })

const RUNS = 5
let w: AppWindow
const found: Record<string, number[]> = {}

beforeAll(async () => {
  w = await launch()
  await w.page.getByTestId('tasks-folder-input').fill(tasksDir)
  await w.page.getByTestId('tasks-folder-use').click()
  await w.page.getByTestId('task-column').first().waitFor()
})
afterAll(async () => {
  const lines = Object.entries(found).map(([name, times]) => {
    const sorted = [...times].sort((a, b) => a - b)
    return `${name.padEnd(4)} median ${Math.round(sorted[Math.floor(sorted.length / 2)])} ms, worst ${Math.round(sorted.at(-1)!)} ms`
  })
  console.log(`TIMINGS\n${lines.join('\n')}`)
  await w?.app.close()
  rmSync(folder, { recursive: true, force: true })
})

function keep(name: string, ms: number): void {
  ;(found[name] ??= []).push(ms)
}

describe('the bracketed times of the spec (3.7)', () => {
  it('W1: a workspace switch is drawn in under 300 ms', async () => {
    for (let run = 0; run < RUNS; run++) {
      for (const target of ['personal', 'main']) {
        const took = await w.page.evaluate(async (id) => {
          const tab = document.querySelector<HTMLElement>(`[data-workspace="${id}"]`)!
          const started = performance.now()
          tab.click()
          while (tab.getAttribute('aria-selected') !== 'true') {
            await new Promise((done) => requestAnimationFrame(done))
            if (performance.now() - started > 3000) break
          }
          await new Promise((done) => requestAnimationFrame(done))
          return performance.now() - started
        }, target)
        keep('W1', took)
      }
    }
    expect(Math.max(...found.W1)).toBeLessThan(300)
  })

  it('K4: a task file changed on disk shows on the board in under 2 s', async () => {
    const step = join(tasksDir, 'DEMO-101-contract', 'subtasks', 't1.2-toggle.md')
    for (let run = 0; run < RUNS; run++) {
      const status = run % 2 === 0 ? 'done' : 'todo'
      const changed = performance.now()
      writeFileSync(step, `---\nid: t1.2\ntitle: Toggle in the settings\nstatus: ${status}\n---\n`)
      const card = w.page.locator('[data-testid="task-column"]', {
        hasText: 'Add a dark mode to the demo app'
      })
      await expect
        .poll(() => card.getByTestId('task-progress').innerText(), {
          timeout: 3000,
          interval: 10
        })
        .toBe(status === 'done' ? '2 / 3' : '1 / 3')
      keep('K4', performance.now() - changed)
    }
    expect(Math.max(...found.K4)).toBeLessThan(2000)
  })

  it('F2: a search across the folder answers in under 1 s', async () => {
    await w.page.getByTestId('view-files').click()
    for (let run = 0; run < RUNS; run++) {
      const words = ['toggle in the settings', 'dark mode', 'status', 'plan', 'contract']
      // Typed and timed inside the window, until the results are drawn: no polling in the way.
      const took = await w.page.evaluate(async (word) => {
        const box = document.querySelector<HTMLInputElement>('[data-testid="files-search"]')!
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
        const started = performance.now()
        setValue.call(box, word)
        box.dispatchEvent(new Event('input', { bubbles: true }))
        // The box waits 200 ms after the last key before it searches: that wait is part of the time.
        while (
          !document.querySelector('[data-testid="search-results"], [data-testid="search-empty"]')
        ) {
          await new Promise((done) => requestAnimationFrame(done))
          if (performance.now() - started > 5000) break
        }
        return performance.now() - started
      }, words[run])
      keep('F2', took)
      await w.page.getByTestId('files-search').press('Escape')
      await w.page.locator('[data-testid="search-results"]').waitFor({ state: 'detached' })
    }
    expect(Math.max(...found.F2)).toBeLessThan(1000)
    await w.page.getByTestId('view-board').click()
  })

  it('T2: an approval shows its card in under 1 s', async () => {
    await w.newThread()
    for (let run = 0; run < RUNS; run++) {
      const sent = performance.now()
      await w.send('scenario: approval')
      await w.page.getByTestId('approval').waitFor()
      await w.waitForState('waiting')
      keep('T2', performance.now() - sent)
      await w.page.getByTestId('approval').getByRole('button', { name: /allow/i }).first().click()
      await w.waitForState('idle')
    }
    expect(Math.max(...found.T2)).toBeLessThan(1000)
  })

  it('T5: Stop ends the turn in under 2 s', async () => {
    for (let run = 0; run < RUNS; run++) {
      await w.send('scenario: long')
      await w.page.getByText('Line 5 of a long answer.').last().waitFor()
      const clicked = performance.now()
      await w.page.getByTestId('stop').click()
      await w.waitForState('idle')
      keep('T5', performance.now() - clicked)
    }
    expect(Math.max(...found.T5)).toBeLessThan(2000)
  })
})
