/** Looks a DM can give their game. The first is the default, and the look of the site itself. */
export const THEMES = {
  road: { name: 'The Old Road', about: 'A ruined castle, a campfire and a dragon asleep on its hoard' },
  gothic: { name: 'Blackthorn Court', about: 'A drowned village, a blood-red moon and a court that never sleeps' },
  norse: { name: 'Winter Saga', about: 'Frozen fjords, the world-tree and the serpent among its roots' },
  desert: { name: 'Sunken Stars', about: 'Star-temples, caravans and a sphinx under the sand' },
  fey: { name: 'Moth Court', about: 'Endless twilight, lantern rings and a moth-dragon beneath the roots' },
} as const
export type Theme = keyof typeof THEMES
export const isTheme = (v: unknown): v is Theme => typeof v === 'string' && Object.hasOwn(THEMES, v)
/** Anything unknown, such as a look since withdrawn, is the default. */
export const themeOf = (v: unknown): Theme => (isTheme(v) ? v : 'road')
