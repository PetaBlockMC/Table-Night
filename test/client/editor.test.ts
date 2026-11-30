import { Editor } from '@tiptap/vue-3'
import { flushPromises, mount, shallowMount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick } from 'vue'
import { checkDoc, fromText, PAGE_BYTES, toText, type Doc } from '../../shared/richtext'

const request = vi.hoisted(() => vi.fn())
vi.mock('../../src/lib/api', async (original) => ({ ...(await original<object>()), api: request }))
import App from '../../src/App.vue'
import RichEditor from '../../src/components/RichEditor.vue'
import CampaignPage from '../../src/pages/CampaignPage.vue'
import { clearDraft, draftKey, forgetOldDrafts, readDraft, writeDraft } from '../../src/lib/draft'
import { extensions } from '../../src/lib/editor'
import { mayLeave, trackUnsaved } from '../../src/lib/unsaved'
import { mkState } from './fixtures'

const editors: Editor[] = []
const make = (content: string | Doc = '') => {
  const e = new Editor({ extensions: extensions() })
  editors.push(e)
  e.commands.setContent(content)
  return e
}
const saves = (e: Editor) =>
  expect(checkDoc(e.getJSON(), PAGE_BYTES), JSON.stringify(e.getJSON())).not.toHaveProperty('error')
beforeEach(() => {
  localStorage.clear()
  request.mockReset()
  request.mockResolvedValue({})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  while (editors.length) editors.pop()!.destroy()
  location.hash = ''
})
const nested = '<ul><li><p>x</p>'.repeat(12) + '</li></ul>'.repeat(12)

describe('only ever makes docs the server accepts', () => {
  it.each([
    ['nothing', ''],
    ['Word', '<p class="MsoNormal" style="margin:0"><o:p>Hi</o:p> <u><font color="red">there</font></u></p>'],
    ['Google Docs', '<b style="font-weight:normal" id="docs-internal-guid-1"><p><span>Hi</span></p><br></b>'],
    ['big and small headings', '<h1>A</h1><h2>B</h2><h3>C</h3><h6>D</h6>'],
    ['a table', '<table><tbody><tr><td>A</td><td><ul><li>B</li></ul></td></tr></tbody></table>'],
    ['a numbered list from 4', '<ol start="4" type="a"><li>x</li></ol>'],
    [
      'links of every kind',
      '<p><a href="http://x">a</a><a href="javascript:alert(1)">b</a><a href="https://ok.test" target="_top" class="z">c</a><a href="mailto:a@b.test">d</a></p>',
    ],
    ['a picture from elsewhere', '<p>x<img src="https://x/y.png"></p><img src="data:image/png;base64,AAAA">'],
    ['code and strikes', '<pre><code>a</code></pre><p><s>b</s><code>c</code></p>'],
    [
      'a task list',
      '<ul data-type="taskList"><li data-checked="true"><label><input type="checkbox"></label><div><p>x</p></div></li></ul>',
    ],
    [
      'headings and rules inside quotes and lists',
      '<blockquote><h2>A</h2><hr><p>B</p></blockquote><ul><li><h3>C</h3><hr></li></ul>',
    ],
    ['a list item starting with a list', '<ul><li><ul><li>x</li></ul></li></ul>'],
    ['deep lists', nested],
    ['deep quotes', '<blockquote>'.repeat(12) + '<p>x</p>' + '</blockquote>'.repeat(12)],
  ])('%s', (_label, html) => {
    const e = make(html)
    saves(e)
    const pasted = make()
    pasted.view.pasteHTML(html)
    saves(pasted)
  })
  it('every command', () => {
    const run: ((e: Editor) => boolean)[] = [
      (e) => e.commands.toggleBold(),
      (e) => e.commands.toggleItalic(),
      (e) => e.commands.toggleHeading({ level: 2 }),
      (e) => e.commands.toggleHeading({ level: 3 }),
      (e) => e.commands.toggleBulletList(),
      (e) => e.commands.toggleOrderedList(),
      (e) => e.commands.toggleBlockquote(),
      (e) => e.commands.setHorizontalRule(),
      (e) => e.commands.setMark('link', { href: 'https://a.test' }),
      (e) => e.commands.setHardBreak(),
    ]
    for (const cmd of run) {
      const e = make('<p>Words</p>')
      e.commands.selectAll()
      expect(cmd(e)).toBe(true)
      saves(e)
      expect(e.commands.undo()).toBe(true)
    }
  })
  it('keeps the words when flattening', () => {
    const e = make(nested)
    expect(toText(e.getJSON() as Doc).match(/x/g)).toHaveLength(12)
  })
  it('keeps only good links', () => {
    const e = make('<p><a href="http://x">a</a> <a href="https://ok.test">b</a> <a href="HTTPS://Up.test">c</a></p>')
    const hrefs = [...JSON.stringify(e.getJSON()).matchAll(/"href":"([^"]*)"/g)].map((m) => m[1])
    expect(hrefs).toEqual(['https://ok.test'])
  })
  it('round-trips documents it is given', () => {
    const d = fromText('One\nTwo https://a.test/x\n\nThree')
    expect(toText(make(d).getJSON() as Doc)).toBe(toText(d))
  })
})

describe('RichEditor', () => {
  const open = async (text = 'Words') => {
    const w = mount(RichEditor, {
      props: { modelValue: fromText(text), token: 't', label: 'Update', maxBytes: PAGE_BYTES },
      attachTo: document.body,
    })
    await flushPromises()
    return w
  }
  it('labels its tools and sends changes', async () => {
    const w = await open()
    expect(
      w
        .get('[role=toolbar]')
        .findAll('button')
        .map((b) => b.attributes('aria-label')),
    ).toEqual([
      'Bold',
      'Italic',
      'Heading',
      'Small heading',
      'Bullet list',
      'Numbered list',
      'Quote',
      'Link',
      'Divider',
      'Undo',
      'Redo',
    ])
    expect(w.get('[role=textbox]').attributes('aria-label')).toBe('Update')
    await w.get('[aria-label=Heading]').trigger('click')
    expect(w.emitted('update:modelValue')!.at(-1)![0]).toMatchObject({
      content: [{ type: 'heading', attrs: { level: 2 } }, { type: 'paragraph' }],
    })
    await vi.waitFor(() => expect(w.get('[aria-label=Heading]').attributes('aria-pressed')).toBe('true'))
    w.unmount()
  })
  it('links only to https', async () => {
    const w = await open()
    ;(w.vm as any).editor.commands.selectAll()
    await w.get('[aria-label=Link]').trigger('click')
    const field = w.get('input[aria-label="Link address"]')
    await field.setValue('http://a.test')
    await w.get('form').trigger('submit')
    expect(w.text()).toContain('Use an address starting with https://')
    await field.setValue('https://a.test')
    await w.get('form').trigger('submit')
    expect(JSON.stringify(w.emitted('update:modelValue')!.at(-1))).toContain('"href":"https://a.test"')
    expect(w.find('form').exists()).toBe(false)
    await w.get('[aria-label=Link]').trigger('click')
    await w.get('input[aria-label="Link address"]').setValue('')
    await w.get('form').trigger('submit')
    expect(JSON.stringify(w.emitted('update:modelValue')!.at(-1))).not.toContain('href')
    w.unmount()
  })
  it('counts down near the limit, and says what is wrong', async () => {
    const short = await open('x'.repeat(17_000))
    expect(short.text()).not.toContain('left')
    const near = await open('x'.repeat(18_800))
    expect(near.text()).toContain('1,200 characters left')
    const over = await open('x'.repeat(20_010))
    expect(over.get('[role=alert]').text()).toBe('Use at most 20,000 characters.')
    for (const w of [short, near, over]) w.unmount()
  })
})

describe('drafts', () => {
  const draft = () => ({ title: 'T', doc: fromText('Words'), version: 3, at: Date.now() })
  it('round-trip, apart for each link and place', async () => {
    const key = await draftKey('secret-token', 'post:1')
    expect(key).toMatch(/^draft:[0-9a-f]{64}$/)
    expect(await draftKey('secret-token', 'post:2')).not.toBe(key)
    expect(await draftKey('other-token', 'post:1')).not.toBe(key)
    writeDraft(key, draft())
    expect(readDraft(key)).toMatchObject({ title: 'T', version: 3 })
    expect(JSON.stringify({ ...localStorage })).not.toContain('secret-token')
    clearDraft(key)
    expect(readDraft(key)).toBeNull()
  })
  it('are forgotten after 7 days', () => {
    vi.useFakeTimers()
    writeDraft('draft:a', draft())
    localStorage.setItem('other', 'kept')
    vi.advanceTimersByTime(7 * 864e5 - 1000)
    expect(readDraft('draft:a')).not.toBeNull()
    vi.advanceTimersByTime(2000)
    expect(readDraft('draft:a')).toBeNull()
    forgetOldDrafts()
    expect({ ...localStorage }).toEqual({ other: 'kept' })
  })
  it('read as nothing when damaged', () => {
    for (const s of [
      '{',
      'null',
      '{"title":1}',
      JSON.stringify({ ...draft(), doc: { type: 'doc', content: [{ type: 'script' }] } }),
    ]) {
      localStorage.setItem('draft:x', s)
      expect(readDraft('draft:x'), s).toBeNull()
    }
  })
  it('never stop the writing when storage is blocked or full', () => {
    vi.stubGlobal('localStorage', {
      get length(): number {
        throw new Error('blocked')
      },
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('full')
      },
      removeItem: () => {
        throw new Error('blocked')
      },
      key: () => {
        throw new Error('blocked')
      },
    })
    expect(() => {
      writeDraft('draft:a', draft())
      clearDraft('draft:a')
      forgetOldDrafts()
    }).not.toThrow()
    expect(readDraft('draft:a')).toBeNull()
    vi.unstubAllGlobals()
  })
})

describe('leaving', () => {
  const Writer = defineComponent({
    props: { dirty: Boolean },
    setup(p) {
      trackUnsaved(() => p.dirty)
      return () => null
    },
  })
  it('asks only when something is unsaved', () => {
    const ask = vi.fn(() => false)
    vi.stubGlobal('confirm', ask)
    const w = mount(Writer, { props: { dirty: false } })
    expect(mayLeave()).toBe(true)
    expect(ask).not.toHaveBeenCalled()
    const d = mount(Writer, { props: { dirty: true } })
    expect(mayLeave()).toBe(false)
    d.unmount()
    expect(mayLeave()).toBe(true)
    w.unmount()
  })
  it('guards the tabs', async () => {
    const ask = vi.fn(() => false)
    vi.stubGlobal('confirm', ask)
    request.mockImplementation(async () => mkState())
    const d = mount(Writer, { props: { dirty: true } })
    const w = shallowMount(CampaignPage, { props: { token: 't' } })
    await flushPromises()
    const leaf = (name: string) => w.findAll('.leaf').find((b) => b.text() === name)!
    await leaf('My nights').trigger('click')
    expect(leaf('Home').classes()).toContain('on')
    ask.mockReturnValue(true)
    await leaf('My nights').trigger('click')
    expect(leaf('My nights').classes()).toContain('on')
    d.unmount()
    w.unmount()
  })
  it('guards the address', async () => {
    vi.stubGlobal('confirm', () => false)
    const here = `#/me/${'a'.repeat(32)}`
    location.hash = here
    const w = shallowMount(App)
    const d = mount(Writer, { props: { dirty: true } })
    location.hash = `#/me/${'b'.repeat(32)}`
    dispatchEvent(new Event('hashchange'))
    await nextTick()
    expect(location.hash).toBe(here)
    expect(w.findComponent(CampaignPage).props('token')).toBe('a'.repeat(32))
    d.unmount()
    w.unmount()
  })
})
