import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Proposal } from '../../shared/assistant'
import { useAvailability } from '../../src/lib/availability'
import { ApiError } from '../../src/lib/api'
import { recent, type Said } from '../../src/lib/chat'
import { icsFor } from '../../src/lib/ics'
import { splitLinks } from '../../shared/links'
import { blocked, saveProposal } from '../../src/lib/proposal'
import type { Marks, State } from '../../shared/types'

const prefs = { cadence: 'weekly', startDate: '2027-01-08', startFlex: 3, weekdays: [], minPlayers: 0 } as const
const make = (marks: Marks = {}, year = 2027): State => ({
  campaign: { id: 'c', name: 'C', year, openJoin: true, info: '', theme: 'road', prefs: { ...prefs, weekdays: [] } },
  games: [],
  posts: [],
  morePosts: false,
  subscription: null,
  me: { id: 'a', name: 'A', isDm: false },
  members: [{ id: 'a', name: 'A', isDm: false }],
  availability: { a: marks },
})

describe('saving answers', () => {
  let put: ReturnType<typeof vi.fn<(changes: object) => Promise<void>>>,
    get: ReturnType<typeof vi.fn<() => Promise<State>>>
  const start = async () => {
    const a = useAvailability('t', (async (m: string, _p: string, _t: string, b: any) =>
      m === 'PUT' ? put(b.changes) : get()) as any)
    await a.load()
    return a
  }
  beforeEach(() => {
    vi.useFakeTimers()
    put = vi.fn(async () => {})
    get = vi.fn(async () => make({ '2027-01-01': 'no' }))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('groups edits into one save', async () => {
    const a = await start()
    a.apply({ '2027-01-01': 'yes' })
    a.apply({ '2027-01-02': 'maybe' })
    expect(a.save.value).toBe('saving')
    await vi.advanceTimersByTimeAsync(700)
    expect(put.mock.calls).toEqual([[{ '2027-01-01': 'yes', '2027-01-02': 'maybe' }]])
    expect(a.save.value).toBe('saved')
  })
  it('keeps a failed save and sends it again with newer edits', async () => {
    const a = await start()
    put.mockRejectedValueOnce(new ApiError('down', 0))
    a.apply({ '2027-01-01': 'yes' })
    await a.flush()
    expect([a.save.value, a.saveError.value]).toEqual(['failed', 'down'])
    a.apply({ '2027-01-02': 'no' })
    await a.flush()
    expect(put).toHaveBeenLastCalledWith({ '2027-01-01': 'yes', '2027-01-02': 'no' })
  })
  it('undoes a whole drag at once, back to what was there before', async () => {
    const a = await start()
    a.apply({ '2027-03-01': 'yes' })
    a.paint({ '2027-01-01': 'yes' }, true)
    a.paint({ '2027-01-02': 'yes' }, false)
    a.paint({ '2027-01-01': 'maybe' }, false)
    expect(a.undoStack.value).toHaveLength(2)
    a.undo()
    expect(a.state.value!.availability.a).toEqual({ '2027-01-01': 'no', '2027-03-01': 'yes' })
  })
  it('does not fold a drag that starts on an unchanged night into the step before it', async () => {
    const a = await start()
    a.apply({ '2027-03-01': 'yes' })
    a.paint({}, true)
    a.paint({ '2027-01-02': 'yes' }, false)
    expect(a.undoStack.value).toHaveLength(2)
  })
  it('ignores a slow reply that arrives after a newer one', async () => {
    const a = await start()
    let slow!: (s: State) => void
    get
      .mockImplementationOnce(
        () =>
          new Promise((r) => {
            slow = r
          }),
      )
      .mockImplementationOnce(async () => make({ '2027-05-05': 'yes' }))
    const first = a.load()
    await vi.advanceTimersByTimeAsync(0)
    await a.load()
    slow(make({ '2027-01-01': 'maybe' }))
    await first
    expect(a.state.value!.availability.a).toEqual({ '2027-05-05': 'yes' })
  })
  it('a refresh never hides an edit made while it was loading', async () => {
    const a = await start()
    let slow!: (s: State) => void
    get.mockImplementationOnce(
      () =>
        new Promise((r) => {
          slow = r
        }),
    )
    const l = a.load()
    await vi.advanceTimersByTimeAsync(0)
    a.apply({ '2027-01-09': 'yes' })
    slow(make())
    await l
    expect(a.state.value!.availability.a).toMatchObject({ '2027-01-09': 'yes' })
  })
  it('drops unsaved answers for a year the DM has moved on from', async () => {
    const a = await start()
    put.mockRejectedValue(new ApiError('Dates must be in 2028.', 400))
    a.apply({ '2027-01-01': 'yes' })
    await a.flush()
    get.mockImplementation(async () => make({}, 2028))
    await a.load()
    expect(a.state.value!.availability.a).toEqual({})
    expect([a.save.value, a.undoStack.value.length]).toEqual(['saved', 0])
    put.mockClear()
    await a.flush()
    expect(put).not.toHaveBeenCalled()
  })
})

describe('applying a proposal', () => {
  const proposal = (): Proposal => ({
    changes: {},
    settings: { name: 'New' },
    info: null,
    post: { title: 'T', body: 'B' },
    page: null,
    games: [{ date: '2027-02-05', remove: false, time: '', place: '', note: '' }],
    lines: [
      { part: 'settings', text: 's' },
      { part: '2027-02-05', text: 'g' },
      { part: 'post', text: 'p' },
    ],
  })
  it('ticks off what was saved, and does not repeat it on a second try', async () => {
    const calls: string[] = []
    let down = true
    const request = (async (m: string, path: string) => {
      calls.push(`${m} ${path}`)
      if (path === '/dm/posts' && down) throw new ApiError('down', 0)
      return { sent: 1, failed: 0 }
    }) as any
    const p = proposal(),
      o = { token: 't', notify: true, prefs: { ...prefs, weekdays: [] }, request, mark: async () => {} }
    await expect(saveProposal(p, o)).rejects.toThrow('down')
    expect(p.lines.map((l) => !!l.done)).toEqual([true, true, false])
    down = false
    calls.length = 0
    expect(await saveProposal(p, o)).toBe('Emailed 1.')
    expect(calls).toEqual(['POST /dm/posts'])
  })
  it('adds a wiki page once', async () => {
    const calls: unknown[][] = []
    let down = true
    const p = {
      ...proposal(),
      settings: {},
      games: [],
      post: null,
      changes: { '2027-03-05': 'yes' as const },
      page: { title: 'Barovia', section: 'Places', text: 'Fog.' },
      lines: [{ part: 'page', text: 'w' }],
    }
    const o = {
      token: 't',
      notify: true,
      prefs: { ...prefs, weekdays: [] },
      request: (async (...a: unknown[]) => (calls.push(a), { id: 'n' })) as any,
      mark: async () => {
        if (down) throw new ApiError('down', 0)
      },
    }
    await expect(saveProposal(p, o)).rejects.toThrow('down')
    expect(p.lines).toMatchObject([{ done: true }])
    down = false
    expect(await saveProposal(p, o)).toBe('')
    expect(calls).toEqual([['POST', '/dm/wiki/pages', 't', { title: 'Barovia', sectionName: 'Places', text: 'Fog.' }]])
  })
  it('needs a wiki page to have a title, section and text', () => {
    const page = { title: 'T', section: 'S', text: 'B' }
    expect(blocked({ ...proposal(), page })).toBe('')
    for (const k of ['title', 'section', 'text'])
      expect(blocked({ ...proposal(), page: { ...page, [k]: ' ' } })).toContain('wiki page')
  })
  it('needs the update to have a title and text', () => {
    expect(blocked(proposal())).toBe('')
    expect(blocked({ ...proposal(), post: { title: ' ', body: 'B' } })).not.toBe('')
    expect(blocked({ ...proposal(), post: null })).toBe('')
  })
})

it('sends only the recent chat that fits', () => {
  const say = (text: string): Said => ({ role: 'user', text })
  expect(recent(Array.from({ length: 30 }, (_, i) => say(String(i))))).toHaveLength(11)
  const big = recent(
    Array.from({ length: 11 }, () => ({
      ...say('x'),
      calls: [{ name: 'edit_info', args: { text: 'é'.repeat(10_000) } }],
    })),
  )
  expect(big.length).toBeLessThan(4)
  expect(recent([{ ...say('x'), calls: [{ name: 'n', args: { text: 'x'.repeat(90_000) } }] }])).toHaveLength(1)
})

it('finds links, keeping brackets that belong to them', () => {
  const links = (t: string) => splitLinks(t).filter((_, i) => i % 2)
  expect(links('see https://en.wikipedia.org/wiki/Strahd_(D&D).')).toEqual([
    'https://en.wikipedia.org/wiki/Strahd_(D&D)',
  ])
  expect(links('(see https://a.test/x), and https://b.test!')).toEqual(['https://a.test/x', 'https://b.test'])
  expect(links('http://a.test javascript:x https:// https://...')).toEqual([])
  for (const t of ['a https://b.test/ c', '(https://a.test/(x))).', '']) expect(splitLinks(t).join('')).toBe(t)
})

describe('calendar files', () => {
  const g = { id: 'g1', date: '2027-12-31', time: '18:30', place: 'The Inn, upstairs', note: 'Bring dice;\nand snacks' }
  it('writes a timed game', () => {
    const s = icsFor(g, 'Curse', new Date('2027-01-01T00:00:00.123Z'))
    expect(s).toContain('DTSTART:20271231T183000\r\nDURATION:PT4H')
    expect(s).toContain('DTSTAMP:20270101T000000Z')
    expect(s).toContain('LOCATION:The Inn\\, upstairs\r\nDESCRIPTION:Bring dice\\;\\nand snacks')
  })
  it('writes an all-day game, and folds long lines whole', () => {
    const s = icsFor({ ...g, time: '', note: '🐉'.repeat(100) }, 'Curse')
    expect(s).toContain('DTSTART;VALUE=DATE:20271231\r\nDTEND;VALUE=DATE:20280101')
    for (const line of s.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
    expect(s.replaceAll('\r\n ', '')).toContain('🐉'.repeat(100))
  })
})
