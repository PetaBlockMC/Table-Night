export const LIMITS = {
  chatPerCampaign: 100,
  chatPerSite: 500,
  signupsPerCampaign: 30,
  signupsPerPerson: 3,
  recoveriesPerAddress: 5,
  newsPerCampaign: 10,
  emailsPerSite: 500,
  picturesPerCampaign: 30,
  // Chat pictures and avatars, so they can't use up what updates and wiki pages need.
  talkPicturesPerSite: 100,
  talkPicturesPerCampaign: 30,
  talkPicturesPerPerson: 15,
  avatarsPerPerson: 5,
  avatarsPerCampaign: 20,
  // Passes to the voice relay, whose traffic is paid for.
  voicePerCampaign: 300,
  voicePerPerson: 40,
  voicePerSite: 2000,
  // A month of these stays under the 5,000 free re-encodes.
  picturesPerSite: 140,
}
/** Every email and every chat message, across the whole site. */
export const ALL_EMAIL = 'email:*',
  ALL_CHAT = '*',
  ALL_PICTURES = 'picture:*',
  ALL_TALK_PICTURES = 'talk-picture:*',
  ALL_VOICE = 'voice:*'
export interface Charge {
  scope: string
  max: number
  n?: number
}

/** A request's context, or anything else that has the bindings. */
type Has = { env: Env }

const today = () => new Date().toISOString().slice(0, 10)

/** Adds n to today's total only if that stays within max. A refusal changes nothing. */
async function take(c: Has, { scope, max, n = 1 }: Charge): Promise<boolean> {
  const row = await c.env.DB.prepare(
    `INSERT INTO chat_usage (scope, day, count) SELECT ?1, ?2, ?3 WHERE ?3 <= ?4
    ON CONFLICT (scope, day) DO UPDATE SET count = count + ?3 WHERE count + ?3 <= ?4 RETURNING count`,
  )
    .bind(scope, today(), n, max)
    .first()
  return row !== null
}
export async function refund(c: Has, charges: Pick<Charge, 'scope' | 'n'>[]) {
  if (!charges.length) return
  await c.env.DB.batch(
    charges.map(({ scope, n = 1 }) =>
      c.env.DB.prepare('UPDATE chat_usage SET count = max(0, count - ?3) WHERE scope = ?1 AND day = ?2').bind(
        scope,
        today(),
        n,
      ),
    ),
  )
}
/** Takes every charge or none. Returns the scope that was full, or null. */
export async function spend(c: Has, charges: Charge[]): Promise<string | null> {
  for (const [i, x] of charges.entries()) {
    if (await take(c, x)) continue
    await refund(c, charges.slice(0, i))
    return x.scope
  }
  return null
}
