import { describe, expect, it } from 'vitest'
import { buildProposal } from '../../shared/assistant'
import { copyWeek, matchPattern, plan } from '../../shared/patterns'
import { bestNights, followingGame, planSchedule, rateNight, startInYear } from '../../shared/planner'
import { addMonths, isDate } from '../../shared/dates'
import type { State } from '../../shared/types'

const pat = (o: object) => ({
  mode: 'weekday' as const,
  ordinals: [] as number[],
  weekdays: [5],
  months: [] as number[],
  ...o,
})
describe('patterns', () => {
  it('finds first, third and last Friday', () => {
    expect(matchPattern(2027, pat({ ordinals: [1, 3, -1], months: [0] }))).toEqual([
      '2027-01-01',
      '2027-01-15',
      '2027-01-29',
    ])
  })
  it('fifth only where it exists; last does not duplicate it', () => {
    expect(matchPattern(2027, pat({ ordinals: [5], months: [0, 1] }))).toEqual(['2027-01-29'])
    expect(matchPattern(2027, pat({ ordinals: [5, -1], months: [0] }))).toEqual(['2027-01-29'])
  })
  it('every Friday of the year', () => expect(matchPattern(2027, pat({}))).toHaveLength(53))
  it('week mode uses calendar rows', () => {
    // 1 Jan 2027 is a Friday: row 1 is Jan 1-2, row 2 is Jan 3-9
    expect(matchPattern(2027, pat({ mode: 'week', ordinals: [2], weekdays: [0, 5], months: [0] }))).toEqual([
      '2027-01-03',
      '2027-01-08',
    ])
    expect(matchPattern(2027, pat({ mode: 'week', ordinals: [-1], weekdays: [0], months: [0] }))).toEqual([
      '2027-01-31',
    ])
  })
  it('plan skips the past, no-ops and optionally marked nights', () => {
    const marks = { '2027-01-08': 'no', '2027-01-15': 'yes' } as const
    const d = ['2027-01-01', '2027-01-08', '2027-01-15', '2027-01-22']
    expect(plan(d, () => 'yes', marks, '2027-01-02', false)).toEqual({ '2027-01-08': 'yes', '2027-01-22': 'yes' })
    expect(plan(d, () => 'yes', marks, '2027-01-02', true)).toEqual({ '2027-01-22': 'yes' })
  })
  it('copies a week without erasing from blanks', () => {
    const c = copyWeek(2027, '2027-01-05', 2, { '2027-01-08': 'yes', '2027-01-18': 'no' }, '2027-01-01', false)
    expect(c['2027-01-22']).toBe('yes')
    expect(c['2027-01-15']).toBeUndefined()
    expect('2027-01-18' in c).toBe(false)
  })
})
const state = (over: object = {}): State => ({
  campaign: {
    id: 'c',
    name: 'C',
    year: 2027,
    openJoin: true,
    info: '',
    theme: 'road',
    prefs: { cadence: 'biweekly', startDate: '2027-01-08', startFlex: 3, weekdays: [5], minPlayers: 1, ...over },
  },
  games: [],
  posts: [],
  morePosts: false,
  subscription: null,
  me: { id: 'd', name: 'D', isDm: true },
  members: [
    { id: 'd', name: 'D', isDm: true },
    { id: 'a', name: 'A', isDm: false },
    { id: 'b', name: 'B', isDm: false },
  ],
  availability: { d: {}, a: {}, b: {} },
})
const all = (s: State, d: string, st: 'yes' | 'maybe' = 'yes') => {
  for (const m of s.members) s.availability[m.id]![d] = st
}
describe('planner', () => {
  it('needs the DM and the minimum', () => {
    const s = state()
    s.availability.a!['2027-01-08'] = 'yes'
    expect(rateNight('2027-01-08', s).playable).toBe(false)
    s.availability.d!['2027-01-08'] = 'maybe'
    expect(rateNight('2027-01-08', s)).toMatchObject({ playable: true, everyone: false })
    s.campaign.prefs.minPlayers = 0
    expect(rateNight('2027-01-08', s).playable).toBe(false)
  })
  it('ranks everyone nights first', () => {
    const s = state()
    all(s, '2027-03-02', 'maybe')
    for (const m of ['d', 'a']) s.availability[m]!['2027-01-08'] = 'yes'
    expect(bestNights(s, '2027-01-01').map((n) => n.date)).toEqual(['2027-03-02', '2027-01-08'])
  })
  it('schedules near the start, keeps rhythm and reports gaps', () => {
    const s = state()
    all(s, '2027-01-09')
    all(s, '2027-01-22')
    all(s, '2027-02-19')
    expect(
      planSchedule(s, '2027-01-01')
        .slice(0, 4)
        .map((x) => x.night?.date),
    ).toEqual(['2027-01-09', '2027-01-22', undefined, '2027-02-19'])
    expect(planSchedule(s, '2027-01-20')[0]!.night?.date).toBe('2027-01-22')
  })
  it('finds the game after the next confirmed one', () => {
    const s = state()
    expect(followingGame(s, '2027-01-01')).toEqual({ date: '2027-01-08', confirmed: false })
    s.games = [{ id: '1', date: '2027-01-09', time: '', place: '', note: '' }]
    expect(followingGame(s, '2027-01-01')).toEqual({ date: '2027-01-22', confirmed: false })
    s.games.push({ id: '2', date: '2027-01-30', time: '', place: '', note: '' })
    expect(followingGame(s, '2027-01-01')).toEqual({ date: '2027-01-30', confirmed: true })
    expect(followingGame(s, '2027-12-31')).toBeNull()
    // an announced game is never its own following game, wherever it falls among the others
    expect(followingGame(s, '2027-01-01', '2027-01-09')?.date).toBe('2027-01-30')
    const after = followingGame(s, '2027-01-01', '2027-01-30')!
    expect(after.confirmed).toBe(false)
    expect(after.date >= '2027-02-06').toBe(true)
    s.games = []
    expect(followingGame(s, '2027-01-01', '2027-01-08')?.date).toBe('2027-01-22') // cancelled
  })
  it('plans around confirmed games', () => {
    const s = state({ cadence: 'weekly' })
    for (let d = 1; d < 29; d++) all(s, `2027-01-${String(d).padStart(2, '0')}`)
    s.games = [{ id: '1', date: '2027-01-16', time: '', place: '', note: '' }]
    const plan = planSchedule(s, '2027-01-01').flatMap((x) => (x.night ? [x.night.date] : []))
    expect(plan.slice(0, 4)).toEqual(['2027-01-08', '2027-01-16', '2027-01-22', '2027-01-28'])
    // a game just played takes its slot, so nothing else is suggested beside it
    expect(planSchedule(s, '2027-01-17')[0]!.night?.date).toBe('2027-01-22')
    // a game between two beats keeps suggestions off the nights around it
    const t = state()
    for (const d of ['2027-01-11', '2027-01-16', '2027-01-22']) all(t, d)
    t.campaign.prefs.startFlex = 3
    t.games = [{ id: '1', date: '2027-01-15', time: '', place: '', note: '' }]
    expect(
      planSchedule(t, '2027-01-01')
        .slice(0, 2)
        .map((x) => x.night?.date),
    ).toEqual([undefined, '2027-01-22'])
  })
  it('lists every beat once even with several games near it', () => {
    const s = state()
    s.games = ['2027-01-08', '2027-01-09', '2027-01-10'].map((date) => ({
      id: date,
      date,
      time: '',
      place: '',
      note: '',
    }))
    const ideals = planSchedule(s, '2027-01-01').map((x) => x.ideal)
    expect(new Set(ideals).size).toBe(ideals.length)
  })
  it('carries the rhythm into another year', () => {
    const p = state().campaign.prefs // every 2 weeks from 8 Jan 2027
    expect(startInYear(p, 2027)).toBe('2027-01-08')
    expect(startInYear(p, 2028)).toBe('2028-01-07')
    expect(startInYear(p, 2026)).toBe('2026-01-09')
    expect(startInYear({ ...p, cadence: 'monthly', startDate: '2027-06-30' }, 2028)).toBe('2028-01-30')
    expect(startInYear(p, 2029).startsWith('2029-01')).toBe(true)
  })
  it('honours start flexibility', () => {
    const s = state({ startFlex: 0 })
    all(s, '2027-01-09')
    expect(planSchedule(s, '2027-01-01')[0]!.night).toBeNull()
  })
})
it('dates', () => {
  expect(addMonths('2027-01-31', 1)).toBe('2027-02-28')
  expect(isDate('2027-02-30')).toBe(false)
})
describe('assistant proposals', () => {
  const o = {
    year: 2027,
    marks: { '2027-07-02': 'yes' } as const,
    today: '2027-01-01',
    isDm: false,
    info: 'Old',
    games: [{ id: 'g', date: '2027-02-05', time: '18:30', place: 'Inn', note: '' }],
  }
  it('applies calls in order, so exceptions win', () => {
    const { proposal } = buildProposal(
      [
        { name: 'mark_pattern', args: { mode: 'weekday', weekdays: [5], status: 'yes' } },
        { name: 'mark_pattern', args: { mode: 'weekday', weekdays: [5], months: [7], status: 'no' } },
      ],
      o,
    )
    expect(proposal!.changes['2027-07-02']).toBe('no')
    expect(proposal!.changes['2027-08-06']).toBe('yes')
    expect(Object.keys(proposal!.changes)).toHaveLength(53)
  })
  it('drops malformed calls and DM settings from players', () => {
    for (const c of [
      { name: 'mark_dates', args: { dates: ['2026-01-01'], status: 'yes' } },
      { name: 'mark_dates', args: { dates: ['2027-01-05'], status: 'toString' } },
      { name: 'mark_pattern', args: { mode: 'weekday', weekdays: ['Fri'], status: 'no' } },
      { name: 'copy_week', args: { source: '2027-01-01', every: 0 } },
      { name: 'change_settings', args: { cadence: 'weekly' } },
      { name: 'drop_tables', args: {} },
    ]) {
      const r = buildProposal([c], o)
      expect(r.proposal).toBeNull()
      expect(r.problems).toHaveLength(1)
    }
  })
  it('edits the game page for the DM only, keeping unmentioned details', () => {
    const calls = [
      { name: 'remove_game', args: { date: '2027-02-05' } },
      { name: 'schedule_game', args: { date: '2027-02-12', time: '19:00' } },
      { name: 'write_update', args: { title: 'T', body: 'B' } },
      { name: 'edit_info', args: { mode: 'append', text: 'New' } },
    ]
    expect(buildProposal(calls, o).proposal).toBeNull()
    expect(buildProposal(calls, { ...o, isDm: true }).proposal).toMatchObject({
      post: { title: 'T' },
      info: { text: 'Old\nNew', base: 'Old' },
      games: [{ remove: true }, { date: '2027-02-12', place: '' }],
    })
    expect(
      buildProposal([{ name: 'schedule_game', args: { date: '2027-02-05', time: '20:00' } }], { ...o, isDm: true })
        .proposal!.games,
    ).toMatchObject([{ time: '20:00', place: 'Inn' }])
  })
  it('drafts one new wiki page, for the DM only', () => {
    const write = (args: object) => ({
      name: 'write_wiki_page',
      args: { title: 'Barovia', section: 'Places', text: 'Fog.', ...args },
    })
    const { proposal, accepted } = buildProposal([write({})], { ...o, isDm: true })
    expect(proposal!.page).toEqual({ title: 'Barovia', section: 'Places', text: 'Fog.' })
    expect(proposal!.lines).toEqual([{ part: 'page', text: 'New hidden wiki page: Barovia, in Places' }])
    expect(accepted).toHaveLength(1)
    expect(buildProposal([write({})], o)).toMatchObject({
      proposal: null,
      problems: ['the wiki, which only the DM can write'],
    })
    for (const bad of [
      { title: 'x'.repeat(81) },
      { title: ' ' },
      { section: 'x'.repeat(41) },
      { section: '' },
      { text: '' },
      { text: 'x'.repeat(5001) },
    ])
      expect(buildProposal([write(bad)], { ...o, isDm: true })).toMatchObject({
        proposal: null,
        problems: [expect.any(String)],
      })
    const two = buildProposal([write({}), write({ title: 'Vallaki' })], { ...o, isDm: true })
    expect(two.proposal!.page!.title).toBe('Barovia')
    expect(two.problems).toHaveLength(1)
  })
  it('drops bad game page edits', () => {
    for (const c of [
      { name: 'schedule_game', args: { date: '2026-12-31' } },
      { name: 'schedule_game', args: { date: '2027-03-05', time: '6pm' } },
      { name: 'remove_game', args: { date: '2027-03-05' } },
      { name: 'write_update', args: { title: 'x', body: '' } },
      { name: 'edit_info', args: { mode: 'x', text: 'y' } },
      { name: 'edit_info', args: { mode: 'replace', text: 'y'.repeat(5001) } },
    ])
      expect(buildProposal([c], { ...o, isDm: true })).toMatchObject({ proposal: null, problems: [expect.any(String)] })
  })
  it('remembers only what made it into the proposal', () => {
    const { accepted, problems } = buildProposal(
      [
        { name: 'mark_dates', args: { dates: ['2027-01-05'], status: 'yes' } },
        { name: 'mark_dates', args: { dates: ['2020-01-05'], status: 'yes' } },
        { name: 'change_settings', args: { cadence: 'monthly', start_flex: 9 } },
        { name: 'drop_tables', args: {} },
      ],
      { ...o, isDm: true },
    )
    expect(problems).toHaveLength(3)
    expect(accepted).toEqual([
      { name: 'mark_dates', args: { dates: ['2027-01-05'], status: 'yes' } },
      { name: 'change_settings', args: { cadence: 'monthly' } },
    ])
  })
  it('refuses an oversized request whole', () => {
    expect(
      buildProposal(Array(21).fill({ name: 'mark_dates', args: { dates: ['2027-01-05'], status: 'yes' } }), o).proposal,
    ).toBeNull()
  })
  it('marks every other week', () => {
    const { proposal } = buildProposal(
      [{ name: 'mark_interval', args: { start: '2027-01-08', every: 2, to: '2027-02-10', status: 'yes' } }],
      o,
    )
    expect(Object.keys(proposal!.changes)).toEqual(['2027-01-08', '2027-01-22', '2027-02-05'])
  })
  it('lets the DM change settings', () => {
    expect(
      buildProposal([{ name: 'change_settings', args: { cadence: 'monthly', min_players: 3, start_flex: 9 } }], {
        ...o,
        isDm: true,
      }),
    ).toMatchObject({
      proposal: { settings: { prefs: { cadence: 'monthly', minPlayers: 3 } } },
      problems: ['how far the start can move'],
    })
  })
})
