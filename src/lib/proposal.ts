import type { Proposal } from '../../shared/assistant'
import type { Change } from '../../shared/patterns'
import type { Prefs } from '../../shared/types'
import type { api } from './api'

interface Sent {
  sent?: number
  failed?: number
  note?: string
}

/**
 * Saves a proposal, piece by piece. Finished pieces are cleared and ticked off as they go,
 * so trying again after a failure can't repeat a post or an email.
 */
export async function saveProposal(
  p: Proposal,
  o: { token: string; notify: boolean; prefs: Prefs; request: typeof api; mark: (c: Change) => Promise<void> },
): Promise<string> {
  let sent = 0,
    failed = 0,
    note = ''
  const count = (r: Sent) => {
    sent += r.sent ?? 0
    failed += r.failed ?? 0
    note ||= r.note ?? ''
  }
  const done = (...parts: string[]) => {
    for (const l of p.lines) if (parts.includes(l.part)) l.done = true
  }
  if (Object.keys(p.settings).length || p.info) {
    const { prefs, ...rest } = p.settings
    await o.request('PATCH', '/dm/campaign', o.token, {
      ...rest,
      ...(prefs && { prefs: { ...o.prefs, ...prefs } }),
      ...(p.info && { info: p.info.text, infoBase: p.info.base }),
    })
    p.settings = {}
    p.info = null
    done('settings', 'info')
  }
  while (p.games[0]) {
    const { date, remove, ...g } = p.games[0]
    count(
      remove
        ? await o.request<Sent>('DELETE', `/dm/games/${date}${o.notify ? '?notify=1' : ''}`, o.token)
        : await o.request<Sent>('PUT', `/dm/games/${date}`, o.token, { ...g, notify: o.notify }),
    )
    p.games.shift()
    done(date)
  }
  if (p.post) {
    count(await o.request<Sent>('POST', '/dm/posts', o.token, { ...p.post, notify: o.notify }))
    p.post = null
    done('post')
  }
  if (p.page) {
    const { title, section, text } = p.page
    await o.request('POST', '/dm/wiki/pages', o.token, { title, sectionName: section, text })
    p.page = null
    done('page')
  }
  if (Object.keys(p.changes).length) {
    await o.mark(p.changes)
    done('nights')
  }
  return note || (sent || failed ? `Emailed ${sent}${failed ? `; ${failed} could not be sent` : ''}.` : '')
}
/** Why a proposal can't be applied as it stands, or ''. */
export const blocked = (p: Proposal) =>
  p.post && !(p.post.title.trim() && p.post.body.trim())
    ? 'The update needs a title and some text.'
    : p.page && !(p.page.title.trim() && p.page.section.trim() && p.page.text.trim())
      ? 'The wiki page needs a title, a section and some text.'
      : ''
