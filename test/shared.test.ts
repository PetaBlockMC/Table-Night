import { describe, expect, it } from 'vitest'
import { copyWeek, matchPattern, plan } from '../shared/patterns'
import { bestNights, planSchedule, rateNight } from '../shared/planner'
import { addMonths, isDate } from '../shared/dates'
import type { State } from '../shared/types'

const pat = (o: object) => ({ mode: 'weekday' as const, ordinals: [] as number[], weekdays: [5], months: [] as number[], ...o })
describe('patterns', () => {
  it('finds first, third and last Friday', () => {
    expect(matchPattern(2027, pat({ ordinals: [1, 3, -1], months: [0] }))).toEqual(['2027-01-01', '2027-01-15', '2027-01-29'])
  })
  it('fifth only where it exists; last does not duplicate it', () => {
    expect(matchPattern(2027, pat({ ordinals: [5], months: [0, 1] }))).toEqual(['2027-01-29'])
    expect(matchPattern(2027, pat({ ordinals: [5, -1], months: [0] }))).toEqual(['2027-01-29'])
  })
  it('every Friday of the year', () => expect(matchPattern(2027, pat({}))).toHaveLength(53))
  it('week mode uses calendar rows', () => {
    // 1 Jan 2027 is a Friday: row 1 is Jan 1-2, row 2 is Jan 3-9
    expect(matchPattern(2027, pat({ mode: 'week', ordinals: [2], weekdays: [0, 5], months: [0] }))).toEqual(['2027-01-03', '2027-01-08'])
    expect(matchPattern(2027, pat({ mode: 'week', ordinals: [-1], weekdays: [0], months: [0] }))).toEqual(['2027-01-31'])
  })
  it('plan skips the past, no-ops and optionally marked nights', () => {
    const marks = { '2027-01-08': 'no', '2027-01-15': 'yes' } as const
    const d = ['2027-01-01', '2027-01-08', '2027-01-15', '2027-01-22']
    expect(plan(d, () => 'yes', marks, '2027-01-02', false)).toEqual({ '2027-01-08': 'yes', '2027-01-22': 'yes' })
    expect(plan(d, () => 'yes', marks, '2027-01-02', true)).toEqual({ '2027-01-22': 'yes' })
  })
  it('copies a week without erasing from blanks', () => {
    const c = copyWeek(2027, '2027-01-05', 2, { '2027-01-08': 'yes', '2027-01-18': 'no' }, '2027-01-01', false)
    expect(c['2027-01-22']).toBe('yes'); expect(c['2027-01-15']).toBeUndefined(); expect('2027-01-18' in c).toBe(false)
  })
})
const state = (over: object = {}): State => ({
  campaign: { id: 'c', name: 'C', year: 2027, openJoin: true, prefs: { cadence: 'biweekly', startDate: '2027-01-08', startFlex: 3, weekdays: [5], minPlayers: 1, ...over } },
  me: { id: 'd', name: 'D', isDm: true },
  members: [{ id: 'd', name: 'D', isDm: true }, { id: 'a', name: 'A', isDm: false }, { id: 'b', name: 'B', isDm: false }],
  availability: { d: {}, a: {}, b: {} },
})
const all = (s: State, d: string, st: 'yes' | 'maybe' = 'yes') => { for (const m of s.members) s.availability[m.id]![d] = st }
describe('planner', () => {
  it('needs the DM and the minimum', () => {
    const s = state(); s.availability.a!['2027-01-08'] = 'yes'
    expect(rateNight('2027-01-08', s).playable).toBe(false)
    s.availability.d!['2027-01-08'] = 'maybe'
    expect(rateNight('2027-01-08', s)).toMatchObject({ playable: true, everyone: false })
    s.campaign.prefs.minPlayers = 0
    expect(rateNight('2027-01-08', s).playable).toBe(false)
  })
  it('ranks everyone nights first', () => {
    const s = state(); all(s, '2027-03-02', 'maybe')
    for (const m of ['d', 'a']) s.availability[m]!['2027-01-08'] = 'yes'
    expect(bestNights(s, '2027-01-01').map((n) => n.date)).toEqual(['2027-03-02', '2027-01-08'])
  })
  it('schedules near the start, keeps rhythm and reports gaps', () => {
    const s = state(); all(s, '2027-01-09'); all(s, '2027-01-22'); all(s, '2027-02-19')
    expect(planSchedule(s, '2027-01-01').slice(0, 4).map((x) => x.night?.date)).toEqual(['2027-01-09', '2027-01-22', undefined, '2027-02-19'])
    expect(planSchedule(s, '2027-01-20')[0]!.night?.date).toBe('2027-01-22')
  })
  it('honours start flexibility', () => {
    const s = state({ startFlex: 0 }); all(s, '2027-01-09')
    expect(planSchedule(s, '2027-01-01')[0]!.night).toBeNull()
  })
})
it('dates', () => { expect(addMonths('2027-01-31', 1)).toBe('2027-02-28'); expect(isDate('2027-02-30')).toBe(false) })
