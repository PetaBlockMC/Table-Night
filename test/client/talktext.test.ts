import { describe, expect, it } from 'vitest'
import { onlyEmojis, parseTalk, videoOf, videosIn, type Bit } from '../../shared/talktext'
import { EMOJIS, findEmojis } from '../../src/lib/emoji'

/** Short for reading: <b>..</b>, with links as <a href>. */
const flat = (bits: Bit[]): string =>
  bits
    .map((b) =>
      b.t === 'text'
        ? b.text
        : b.t === 'link'
          ? `<a ${b.href}>`
          : b.t === 'code'
            ? `<c>${b.text}</c>`
            : `<${b.t}>${flat(b.bits)}</${b.t}>`,
    )
    .join('')
const read = (s: string) =>
  parseTalk(s).map((p) => (p.t === 'pre' ? `pre:${p.text}` : (p.t === 'quote' ? '> ' : '') + flat(p.bits)))
const one = (s: string) => read(s).join('|')

describe('formatting', () => {
  it.each([
    ['plain words', 'plain words'],
    ['**bold** and *it* and _it_ and ~~no~~', '<b>bold</b> and <i>it</i> and <i>it</i> and <s>no</s>'],
    ['***both***', '<b><i>both</i></b>'],
    ['**a *b* c**', '<b>a <i>b</i> c</b>'],
    ['*a **b** c*', '<i>a <b>b</b> c</i>'],
    ['`**not bold**`', '<c>**not bold**</c>'],
    ['2 * 3 * 4', '2 * 3 * 4'],
    ['2*3', '2*3'],
    ['snake_case_name', 'snake_case_name'],
    ['** spaced **', '** spaced **'],
    ['\\*stars\\*', '*stars*'],
    ['**unfinished', '**unfinished'],
    ['****', '****'],
    ['``', '``'],
    ['<b>html</b> &amp;', '<b>html</b> &amp;'],
    ['¯\\_(ツ)_/¯', '¯_(ツ)_/¯'],
    // Nothing said is ever lost.
    ['>', '>'],
    ['> ', '> '],
    ['``````', '``````'],
    ['``` ```', '``` ```'],
    ['>:( no', '>:( no'],
    ['>_<', '>_<'],
    ['*a `b*c` d*', '<i>a <c>b*c</c> d</i>'],
    ['_see https://x.y/Foo_(bar) ok_', '<i>see <a https://x.y/Foo_(bar)> ok</i>'],
    ['https://x.y/abc_', '<a https://x.y/abc_>'],
    ['https://x.y/?a=[1]', '<a https://x.y/?a=[1]>'],
    ['_https://x.y/abc_', '<i><a https://x.y/abc></i>'],
    ['[https://x.y]', '[<a https://x.y>]'],
  ])('%s', (s, out) => expect(one(s)).toBe(out))
  it('keeps lines, and knows quotes and code blocks', () => {
    expect(read('a\nb\n\nc')).toEqual(['a\nb\n\nc'])
    expect(read('> said\n> twice\nreply')).toEqual(['> said\ntwice', 'reply'])
    expect(read('see\n```\n**x**\n  y\n```\nok')).toEqual(['see', 'pre:**x**\n  y', 'ok'])
    expect(read('```open')).toEqual(['```open'])
  })
  it('links addresses, leaving the sentence around them', () => {
    expect(one('go https://a.test/x_y_z?q=1.')).toBe('go <a https://a.test/x_y_z?q=1>.')
    expect(one('(https://a.test/b_(c))')).toBe('(<a https://a.test/b_(c)>)')
    expect(one('**https://a.test**')).toBe('<b><a https://a.test></b>')
    for (const s of ['javascript:alert(1)', 'xhttps://a.test', 'https://', 'data:text/html,x']) expect(one(s)).toBe(s)
  })
  it('takes no time over anything', () => {
    const t = performance.now()
    for (const s of ['*', '**', '_a', '~~', '`', '\\', '> ', '```', '*a **b ', 'https://', '😀'])
      for (const x of [s.repeat(1000 / s.length), `${s.repeat(400 / s.length)}x${s.repeat(400 / s.length)}`]) {
        parseTalk(x)
        parseTalk(('http://^' + s).repeat(60).slice(0, 500) + ')'.repeat(500))
        onlyEmojis(x)
      }
    expect(performance.now() - t).toBeLessThan(300)
  })
})
describe('videos', () => {
  const id = 'dQw4w9WgXcQ'
  it.each([
    [`https://www.youtube.com/watch?v=${id}`, 0],
    [`https://m.youtube.com/watch?a=b&v=${id}&t=1m30s`, 90],
    [`https://youtu.be/${id}?t=42`, 42],
    [`https://youtube.com/shorts/${id}`, 0],
    [`https://music.youtube.com/watch?v=${id}`, 0],
    [`https://www.youtube.com/live/${id}?start=7`, 7],
    [`https://youtu.be/${id}?t=<x>`, 0],
  ])('%s', (href, start) => expect(videoOf(href)).toEqual({ id, start }))
  it.each([
    `https://youtube.com.evil.test/watch?v=${id}`,
    `https://notyoutube.com/watch?v=${id}`,
    'https://youtu.be/short',
    `https://youtu.be/${id}"onload=x`,
    'https://youtube.com/@someone',
    'nonsense',
  ])('not %s', (href) => expect(videoOf(href)).toBeNull())
  it('two at most, each once, and none from code', () => {
    const at = (c: string) => `https://youtu.be/${c.repeat(11)}`
    expect(videosIn(parseTalk(`${at('a')} **${at('b')}** ${at('a')} ${at('c')}`)).map((v) => v.id[0])).toEqual([
      'a',
      'b',
    ])
    expect(videosIn(parseTalk('`' + at('a') + '`'))).toEqual([])
  })
})
describe('emojis', () => {
  it('a few alone are shown large', () => {
    for (const s of ['🎲', '🐉🔥', '❤️ 👍🏽', '👩‍🚀']) expect(onlyEmojis(s), s).toBe(true)
    for (const s of ['hi 🎲', '20', '', '🎲'.repeat(6), '*']) expect(onlyEmojis(s), s).toBe(false)
  })
  it('each is there once in its group, and found by any of its words', () => {
    for (const g of EMOJIS) {
      expect(new Set(g.list.map((e) => e.char)).size).toBe(g.list.length)
      for (const e of g.list) expect(e.words && onlyEmojis(e.char), e.char).toBeTruthy()
    }
    expect(findEmojis('drag').flatMap((g) => g.list.map((e) => e.char))).toContain('🐉')
    expect(findEmojis('zzz')).toEqual([])
  })
})
