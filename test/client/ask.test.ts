import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkState } from './fixtures'

const request = vi.hoisted(() => vi.fn())
vi.mock('../../src/lib/api', async (original) => ({ ...(await original<object>()), api: request }))
import AskBox from '../../src/components/AskBox.vue'
import PartyPanel from '../../src/components/PartyPanel.vue'
import UpdatesPanel from '../../src/components/UpdatesPanel.vue'
import { ask, asking } from '../../src/lib/ask'
import { fromText } from '../../shared/richtext'

const press = async (w: { findAll: (s: string) => any[] }, text: string) => {
  await w
    .findAll('button')
    .filter((b) => b.text() === text)
    .at(-1)!
    .trigger('click')
  await flushPromises()
}
let box: ReturnType<typeof mount>
beforeEach(() => {
  request.mockReset()
  request.mockResolvedValue({ token: 'n'.repeat(32) })
  // Some browsers answer "no" for the person, without showing anything.
  vi.stubGlobal('confirm', () => false)
  asking.value = null
  box = mount(AskBox, { attachTo: document.body })
})
afterEach(() => {
  box.unmount()
  vi.unstubAllGlobals()
})
const party = () => {
  const state = mkState()
  return mount(PartyPanel, { props: { state, token: 't', counts: {} } })
}

it("a player's new link is made and shown", async () => {
  const w = party()
  await press(w, 'New link')
  expect(request).not.toHaveBeenCalled()
  expect(box.text()).toContain('old one stops working')
  await press(box, 'Make new link')
  expect(request).toHaveBeenCalledWith('POST', expect.stringMatching(/^\/dm\/members\/\w+\/link$/), 't')
  expect(w.html()).toContain('n'.repeat(32))
  expect(box.find('form').exists()).toBe(false)
})
it('the rest of the party controls ask too, and do nothing when cancelled', async () => {
  const w = party()
  for (const b of ['New link', 'Remove', 'Replace invite link']) {
    await press(w, b)
    await press(box, 'Cancel')
  }
  expect(request).not.toHaveBeenCalled()
  await press(w, 'Remove')
  await press(box, 'Remove')
  await press(w, 'Replace invite link')
  await press(box, 'Replace link')
  expect(request.mock.calls.map((c) => c[0] + c[1].replace(/\/\w+$/, ''))).toEqual([
    'DELETE/dm/members',
    'POST/dm/join-code',
  ])
})
it('deleting an update asks', async () => {
  const s = mkState()
  s.me.isDm = true
  s.posts = [
    { id: '1', title: 'T', doc: fromText('x'), version: 1, createdAt: '2027-01-01 00:00:00', editedAt: null } as any,
  ]
  const w = mount(UpdatesPanel, { props: { state: s, token: 't' } })
  await press(w, 'Delete')
  await press(box, 'Delete')
  expect(request).toHaveBeenCalledWith('DELETE', '/dm/posts/1', 't')
})
it('Escape is no, and a second question takes the place of the first', async () => {
  const first = ask('One?', 'Yes')
  await flushPromises()
  const second = ask('Two?', 'Yes')
  expect(await first).toBe(false)
  await flushPromises()
  expect(box.text()).toContain('Two?')
  box.get('dialog').element.dispatchEvent(new Event('cancel'))
  expect(await second).toBe(false)
})
it('starts on the safe answer', async () => {
  void ask('Really?', 'Remove')
  await flushPromises()
  expect(document.activeElement?.textContent).toBe('Cancel')
})
it('a box the browser closed by itself is no', async () => {
  const q = ask('Really?', 'Remove')
  await flushPromises()
  ;(box.get('dialog').element as HTMLDialogElement).close()
  expect(await Promise.race([q, new Promise((f) => setTimeout(f, 200, 'still asking'))])).toBe(false)
})
