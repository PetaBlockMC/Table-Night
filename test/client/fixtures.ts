import type { State } from '../../shared/types'

/** A campaign of two, seen by its DM. */
export const mkState = (o: Partial<State> = {}): State => ({
  campaign: {
    id: 'c',
    name: 'Strahd',
    year: 2027,
    openJoin: true,
    info: '',
    theme: 'road',
    joinCode: 'j',
    prefs: { cadence: 'weekly', startDate: '2027-01-08', startFlex: 3, weekdays: [5], minPlayers: 0 },
  },
  games: [],
  posts: [],
  morePosts: false,
  subscription: null,
  subscribers: 2,
  me: { id: 'd', name: 'Dee', isDm: true },
  members: [
    { id: 'd', name: 'Dee', isDm: true },
    { id: 'p', name: 'Pip', isDm: false },
  ],
  availability: {},
  ...o,
})
