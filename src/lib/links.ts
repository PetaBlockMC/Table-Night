/** Splits text so that odd entries are https links. Closing brackets belong to a link only if it opened them. */
export function splitLinks(text: string): string[] {
  const out: string[] = []
  let rest = 0
  for (const m of text.matchAll(/https:\/\/[^\s<>"]+/g)) {
    let url = m[0]
    for (;;) {
      const last = url.at(-1)!
      const unopened = last === ')' && url.split(')').length > url.split('(').length
      if (!'.,;:!?'.includes(last) && !unopened) break
      url = url.slice(0, -1)
    }
    if (!/^https:\/\/./.test(url)) continue
    out.push(text.slice(rest, m.index), url)
    rest = m.index + url.length
  }
  return [...out, text.slice(rest)]
}
