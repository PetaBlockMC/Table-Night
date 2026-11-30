export type Status = 'yes' | 'maybe' | 'no'
export type Cadence = 'weekly' | 'biweekly' | 'triweekly' | 'fourweekly' | 'monthly'
export interface Prefs {
  cadence: Cadence
  /** First session, on or around this date. */
  startDate: string
  /** Days either side of startDate that are acceptable. */
  startFlex: number
  /** 0 = Sunday. Empty means any night. */
  weekdays: number[]
  /** Players needed besides the DM. 0 means everyone. */
  minPlayers: number
}
export interface Member { id: string; name: string; isDm: boolean }
export type Marks = Record<string, Status>
export interface Campaign {
  id: string; name: string; year: number; openJoin: boolean; prefs: Prefs
  /** Only sent to the DM. */
  joinCode?: string
}
export interface State {
  campaign: Campaign
  me: Member
  members: Member[]
  availability: Record<string, Marks>
}
export const CADENCES: Record<Cadence, string> = {
  weekly: 'Every week', biweekly: 'Every 2 weeks', triweekly: 'Every 3 weeks',
  fourweekly: 'Every 4 weeks', monthly: 'Once a month',
}
export const MAX_MEMBERS = 20
