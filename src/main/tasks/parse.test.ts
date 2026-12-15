import { describe, expect, it } from 'vitest'
import {
  firstHeading,
  idFromFileName,
  legacyStatus,
  parseTaskFile,
  splitFrontmatter
} from './parse'

describe('a file in the contract format', () => {
  it('gives its id, title, status and the optional fields', () => {
    const parsed = parseTaskFile(
      [
        '---',
        'id: DEMO-1',
        'title: Add a dark mode',
        'status: in-review',
        'created: 2026-01-02',
        'updated: 2026-01-15',
        'jira: DEMO-1',
        'prs:',
        '  - https://example.com/pull/1',
        '---',
        '',
        '# Plan'
      ].join('\n')
    )
    expect(parsed).toEqual({
      format: 'contract',
      id: 'DEMO-1',
      title: 'Add a dark mode',
      status: 'in-review',
      created: '2026-01-02',
      updated: '2026-01-15',
      jira: ['DEMO-1'],
      prs: ['https://example.com/pull/1'],
      problems: []
    })
  })

  it.each(['todo', 'in-progress', 'in-review', 'done', 'dropped'])(
    'knows the status %s',
    (status) => {
      expect(parseTaskFile(`---\nid: a\ntitle: A\nstatus: ${status}\n---\n`).status).toBe(status)
    }
  )

  it('takes a number as an id, and one web address written without a list', () => {
    const parsed = parseTaskFile(
      '---\nid: 42\ntitle: A\nstatus: todo\nprs: https://example.com/pull/2\n---\n'
    )
    expect(parsed).toMatchObject({ id: '42', prs: ['https://example.com/pull/2'], problems: [] })
  })

  it('reads when an older task was opened from its Created line', () => {
    const parsed = parseTaskFile('# Plan\n\n**Ticket:** DEMO-2\n**Created:** 2026-07-17\n')
    expect(parsed.created).toBe('2026-07-17')
  })

  it('reads several tickets, as a list or in one older Ticket line', () => {
    const list = parseTaskFile(
      '---\nid: DEMO-3\ntitle: Two tickets\nstatus: todo\njira:\n  - DEMO-3\n  - DEMO-4\n---\n'
    )
    expect(list.jira).toEqual(['DEMO-3', 'DEMO-4'])
    const one = parseTaskFile('---\nid: DEMO-5\ntitle: One\nstatus: todo\njira: DEMO-5\n---\n')
    expect(one.jira).toEqual(['DEMO-5'])
    const legacy = parseTaskFile('# Plan\n\n**Ticket:** DEMO-6, DEMO-7 and DEMO-6\n')
    expect(legacy.jira).toEqual(['DEMO-6', 'DEMO-7'])
    // Web addresses in the line are kept whole, so they open as they are.
    expect(
      parseTaskFile('# Plan\n\n**Ticket:** https://tickets.example.com/browse/DEMO-8\n').jira
    ).toEqual(['https://tickets.example.com/browse/DEMO-8'])
    // A ticket written another way is kept as it is.
    expect(parseTaskFile('# Plan\n\n**Ticket:** see the board\n').jira).toEqual(['see the board'])
  })

  it('falls back on the first heading when it has no title', () => {
    expect(parseTaskFile('---\nid: a\nstatus: todo\n---\n\n# From the heading\n').title).toBe(
      'From the heading'
    )
  })

  it('says so when the status is not one it knows', () => {
    const parsed = parseTaskFile('---\nid: a\ntitle: A\nstatus: almost\n---\n')
    expect(parsed.status).toBe('unknown')
    expect(parsed.problems).toEqual([
      'The status "almost" is not one of: todo, in-progress, in-review, done, dropped.'
    ])
  })

  it('says so when the status or the id is missing', () => {
    expect(parseTaskFile('---\nid: a\ntitle: A\n---\n')).toMatchObject({
      status: 'unknown',
      problems: ['The frontmatter has no status.']
    })
    expect(parseTaskFile('---\ntitle: A\nstatus: todo\n---\n').problems).toEqual([
      'The frontmatter has no id.'
    ])
  })

  it('says so when an entry of prs is not a web address', () => {
    const parsed = parseTaskFile(
      '---\nid: a\ntitle: A\nstatus: todo\nprs: [see the chat, 7]\n---\n'
    )
    expect(parsed.prs).toEqual([])
    expect(parsed.problems).toEqual([
      'An entry of "prs" is not a web address.',
      'An entry of "prs" is not a web address.'
    ])
  })

  it('reports broken YAML once, and leaves the status to be worked out elsewhere', () => {
    const parsed = parseTaskFile(
      '---\nid: a\ntitle: [unclosed\nstatus: todo\n---\n\n# Still a heading\n'
    )
    expect(parsed.format).toBe('contract')
    expect(parsed.status).toBeUndefined()
    expect(parsed.title).toBe('Still a heading')
    expect(parsed.problems).toHaveLength(1)
    expect(parsed.problems[0]).toMatch(/^The frontmatter is not valid YAML: .*[^:\s]$/)
  })

  it('reports frontmatter that is never closed, or that is not key and value lines', () => {
    expect(parseTaskFile('---\nid: a\n\n# No end\n').problems).toEqual([
      'The frontmatter is opened with --- and never closed.'
    ])
    expect(parseTaskFile('---\n- one\n- two\n---\n').problems).toEqual([
      'The frontmatter is not a list of "key: value" lines.'
    ])
  })
})

describe('a file in the older format', () => {
  it('gives its title from the heading and its fields from the bold lines', () => {
    const parsed = parseTaskFile(
      [
        '# T1.2 Build the toggle',
        '',
        '**Ticket:** DEMO-7',
        '**Status:** [~] in progress',
        '**Updated:** 2026-01-20',
        '**PR:** https://example.com/pull/4 (draft), https://example.com/pull/5',
        '',
        'Text.'
      ].join('\n')
    )
    expect(parsed).toEqual({
      format: 'legacy',
      title: 'T1.2 Build the toggle',
      status: 'in-progress',
      updated: '2026-01-20',
      jira: ['DEMO-7'],
      prs: ['https://example.com/pull/4', 'https://example.com/pull/5'],
      problems: []
    })
  })

  it('keeps only the date of an updated line that goes on after it', () => {
    const updated = (line: string): string | undefined =>
      parseTaskFile(`# A plan\n\n**Updated:** ${line}\n`).updated
    expect(updated('2026-01-20 (T1.2 done, PR opened)')).toBe('2026-01-20')
    expect(updated('on 2026-01-20')).toBe('2026-01-20')
    expect(updated('last week')).toBe('last week')
    expect(updated('')).toBeUndefined()
  })

  it('has no status when it has no status line', () => {
    expect(parseTaskFile('# A plan\n\n**Ticket:** DEMO-7\n').status).toBeUndefined()
  })

  it('does not take a rule in the middle of the text for frontmatter', () => {
    const parsed = parseTaskFile('# A plan\n\n---\n\n**Status:** [x] done\n')
    expect(parsed).toMatchObject({ format: 'legacy', status: 'done' })
  })

  it('reads bold lines at the top only, not one quoted far down in the text', () => {
    const far = '# A plan\n' + '\n'.repeat(40) + '**Status:** [x] done\n'
    expect(parseTaskFile(far).status).toBeUndefined()
  })
})

describe('the status on an older status line', () => {
  it.each([
    ['[x] done', 'done'],
    ['[x]', 'done'],
    ['[x] done (commit pending)', 'done'],
    ['[x] merged', 'done'],
    ['[ ] todo', 'todo'],
    ['[ ] pending', 'todo'],
    ['[ ] |', 'todo'],
    ['[~] in progress', 'in-progress'],
    ['[~] pushed, draft', 'in-progress'],
    ['[~] in review', 'in-review'],
    ['in review', 'in-review'],
    ['[x] dropped — replaced', 'dropped'],
    ['[-] cancelled 2026-01-02', 'dropped'],
    ['done', 'done'],
    ['soon', 'unknown']
  ])('reads "%s" as %s', (line, status) => {
    expect(legacyStatus(line)).toBe(status)
  })
})

describe('small helpers', () => {
  it('finds the frontmatter only at the very top', () => {
    expect(splitFrontmatter('# Title\n---\nid: a\n---\n')).toBeUndefined()
    expect(splitFrontmatter('---\nid: a\n---\nBody')).toEqual({ data: { id: 'a' }, body: 'Body' })
    expect(splitFrontmatter('---\n---\nBody')).toEqual({ data: {}, body: 'Body' })
  })

  it('reads frontmatter that follows the invisible mark some editors put first', () => {
    expect(splitFrontmatter(String.fromCharCode(0xfeff) + '---\nid: a\n---\n')?.data).toEqual({
      id: 'a'
    })
  })

  it('finds the first heading', () => {
    expect(firstHeading('Intro\n\n# The title\n\n## Not this')).toBe('The title')
    expect(firstHeading('## Only a second level')).toBeUndefined()
  })

  it('reads the id an older subtask has by its file name', () => {
    expect(idFromFileName('t1.2-toggle.md')).toBe('t1.2')
    expect(idFromFileName('t3-review.md')).toBe('t3')
    expect(idFromFileName('T2.2b-warm-up.md')).toBe('t2.2b')
    expect(idFromFileName('notes.md')).toBeUndefined()
    expect(idFromFileName('table-of-contents.md')).toBeUndefined()
  })
})
