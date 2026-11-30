import { site } from './http'

export interface Mail {
  to: string
  subject: string
  text: string
  leaveKey?: string
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** Plain text in, text and HTML out. Only https links on our own site become clickable. */
export function render(m: Mail, site: string) {
  const footer = m.leaveKey
    ? `You get these because you confirmed your address. Unsubscribe: ${site}/#/leave/${m.leaveKey}`
    : "If you didn't ask for this, ignore it and you won't be emailed again."
  const text = `${m.text}\n\n--\n${footer}`
  const html = esc(text)
    .split('\n')
    .map((line) =>
      line.replaceAll(
        new RegExp(`${site.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/#/[\\w/-]+`, 'g'),
        (u) => `<a href="${u}">${u}</a>`,
      ),
    )
    .join('<br>')
  return {
    text,
    html: `<div style="font-family:sans-serif;font-size:16px;line-height:1.5;color:#14324c">${html}</div>`,
  }
}

// An object so tests can watch it.
export const mailer = {
  async send(env: Env, m: Mail): Promise<void> {
    const at = site(env)
    await env.EMAIL.send({
      to: m.to,
      from: { email: env.EMAIL_FROM, name: 'Table Night' },
      subject: m.subject,
      ...render(m, at),
      ...(m.leaveKey && {
        headers: {
          'List-Unsubscribe': `<${at}/api/unsubscribe?key=${m.leaveKey}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
      }),
    })
  },
}
