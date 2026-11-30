import type { Doc } from './richtext'
import type { Theme } from './themes'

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
export interface Member {
  id: string
  name: string
  isDm: boolean
  /** The id of their chosen picture. */
  avatar?: string
}
export type Marks = Record<string, Status>
export interface Campaign {
  id: string
  name: string
  year: number
  openJoin: boolean
  prefs: Prefs
  info: string
  theme: Theme
  /** Only sent to the DM. */
  joinCode?: string
}
export interface Game {
  id: string
  date: string
  time: string
  place: string
  note: string
}
export interface Post {
  id: string
  title: string
  /** Its plain text. */
  body: string
  /** Missing from updates written as plain text. */
  doc: Doc | null
  version: number
  createdAt: string
}
export interface WikiEntry {
  id: string
  title: string
  /** Always false for players: hidden pages aren't sent to them. */
  hidden: boolean
  updatedAt: string
}
export interface WikiSection {
  id: string
  name: string
  pages: WikiEntry[]
}
export interface WikiPage extends WikiEntry {
  /** Its section's id. */
  section: string
  doc: Doc
  version: number
  /** Sides are 0 if the picture has been removed. */
  cover: { id: string; alt: string; width: number; height: number } | null
}
export interface State {
  /** Soonest first. */
  games: Game[]
  /** The latest, newest first. */
  posts: Post[]
  morePosts: boolean
  /** Opened from an emailed link, which expires and never carries DM powers. */
  viaEmail?: boolean
  /** Your own signup, with the address masked. */
  subscription: { email: string; active: boolean; news: boolean; recovers: boolean; pending?: string } | null
  /** Confirmed subscribers. Only sent to the DM, and never the addresses. */
  subscribers?: number
  campaign: Campaign
  me: Member
  members: Member[]
  availability: Record<string, Marks>
}
export const CADENCES: Record<Cadence, string> = {
  weekly: 'Every week',
  biweekly: 'Every 2 weeks',
  triweekly: 'Every 3 weeks',
  fourweekly: 'Every 4 weeks',
  monthly: 'Once a month',
}
export const MAX_MEMBERS = 20
/** Choices offered for the settings, and the only ones the server accepts. */
export const START_FLEX: readonly number[] = [0, 3, 7, 14]
export const MAX_MIN_PLAYERS = 10
