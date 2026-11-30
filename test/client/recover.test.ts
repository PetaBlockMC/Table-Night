import { enableAutoUnmount, flushPromises, mount, shallowMount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'

const request = vi.hoisted(() => vi.fn())
vi.mock('../../src/lib/api', async (original) => ({ ...(await original<object>()), api: request }))
import App from '../../src/App.vue'
import EmailSignup from '../../src/components/EmailSignup.vue'
import RecoverPage from '../../src/pages/RecoverPage.vue'
import { ask, asking } from '../../src/lib/ask'

enableAutoUnmount(afterEach)
const Check = defineComponent({
  props: ['modelValue', 'action'],
  emits: ['update:modelValue'],
  setup(p, { emit, expose }) {
    expose({ reset: () => emit('update:modelValue', '') })
    return () => h('i', { class: 'check', onClick: () => emit('update:modelValue', `ok-${p.action}`) })
  },
})
const opts = (props: object) => ({ props: props as any, global: { stubs: { TurnstileBox: Check } } })
const press = async (w: any, text: string) => {
  await w
    .findAll('button')
    .find((b: any) => b.text() === text)!
    .trigger('click')
  await flushPromises()
}
const games = [
  { member: 'a', campaign: 'Strahd', year: 2027, name: 'Dee', isDm: true },
  { member: 'b', campaign: 'Spelljammer', year: 2027, name: 'Pip', isDm: false },
]
beforeEach(() => {
  request.mockReset()
  asking.value = null
})

it('asks for an email only after the bot check', async () => {
  const w = mount(RecoverPage, opts({ token: '' }))
  await w.get('input[type=email]').setValue('me@x.test')
  expect(w.get('form button').attributes('disabled')).toBeDefined()
  await w.get('.check').trigger('click')
  request.mockResolvedValue({ ok: true })
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(request).toHaveBeenCalledWith('POST', '/recover', undefined, { email: 'me@x.test', turnstile: 'ok-recover' })
  expect(w.text()).toContain('If that address is on any games')
})
it('opens the emailed link only on a press, then makes a link for one game', async () => {
  const w = mount(RecoverPage, opts({ token: 'k'.repeat(32) }))
  await flushPromises()
  expect(request).not.toHaveBeenCalled()
  request.mockResolvedValueOnce({ key: 'p', games })
  await press(w, 'Show my games')
  expect(request).toHaveBeenLastCalledWith('POST', '/recover/open', undefined, { key: 'k'.repeat(32) })
  expect(w.text()).toContain('Strahd')
  request.mockResolvedValueOnce({ token: 'n'.repeat(32) })
  await press(w, 'Make new link')
  expect(asking.value!.text).toContain('old link')
  asking.value!.answer(true)
  await flushPromises()
  expect(request).toHaveBeenLastCalledWith('POST', '/recover/link', undefined, { key: 'p', member: 'a' })
  expect((w.get('input[readonly]').element as HTMLInputElement).value).toContain(`/#/me/${'n'.repeat(32)}`)
  expect(w.findAll('a.btn').some((a) => a.attributes('href') === `/#/me/${'n'.repeat(32)}`)).toBe(true)
})
it('says so when there are no games, or the link is spent', async () => {
  const w = mount(RecoverPage, opts({ token: 'k'.repeat(32) }))
  request.mockRejectedValueOnce(new Error('This recovery link has expired'))
  await press(w, 'Show my games')
  expect(w.text()).toContain('has expired')
  expect(w.find('a[href="#/recover"]').exists()).toBe(true)
})
it('has its own address, with and without a key', async () => {
  for (const [hash, token] of [
    ['#/recover', ''],
    [`#/recover/${'k'.repeat(32)}`, 'k'.repeat(32)],
  ]) {
    location.hash = hash!
    const w = shallowMount(App)
    await nextTick()
    expect(w.findComponent(RecoverPage).props('token')).toBe(token)
    w.unmount()
  }
  location.hash = ''
})
it('news is a choice of its own', async () => {
  request.mockResolvedValue({ ok: true })
  const w = mount(EmailSignup, opts({ token: 't', subscription: null }))
  await w.get('input[type=email]').setValue('me@x.test')
  await w.get('input[type=checkbox]').setValue(false)
  await w.get('.check').trigger('click')
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(request).toHaveBeenLastCalledWith('POST', '/subscribe', 't', {
    email: 'me@x.test',
    news: false,
    turnstile: 'ok-subscribe',
  })
  await w.setProps({ subscription: { email: 'm***@x***.test', active: true, news: false, recovers: true } })
  expect(w.text()).toContain('can recover this game')
  await w.get('input[type=checkbox]').setValue(true)
  expect(request).toHaveBeenLastCalledWith('PATCH', '/subscribe', 't', { news: true })
})
it('a link from an email shows no address controls', () => {
  const w = mount(
    EmailSignup,
    opts({ token: 't', viaEmail: true, subscription: { email: 'm', active: true, news: true, recovers: true } }),
  )
  expect(w.findAll('button, input')).toEqual([])
  expect(w.text()).toContain('your own private link')
})

const mine = { email: 'm***@x***.test', active: true, news: false, recovers: true }
const signup = (subscription: object | null) => mount(EmailSignup, opts({ token: 't', subscription }))
it('changing the address keeps the choice about news', async () => {
  const w = signup({ ...mine, news: true })
  await w.setProps({ subscription: mine } as any)
  await press(w, 'Change address')
  expect((w.get('form input[type=checkbox]').element as HTMLInputElement).checked).toBe(false)
  expect(w.text()).toContain('stays until you confirm')
})
it('asks before removing the way back in', async () => {
  request.mockResolvedValue({ ok: true })
  const w = signup(mine)
  await press(w, 'Remove my address')
  expect(request).not.toHaveBeenCalled()
  asking.value!.answer(true)
  await flushPromises()
  expect(request).toHaveBeenCalledWith('DELETE', '/subscribe', 't')
})
it('shows a change that waits, and calling it off leaves the address', async () => {
  request.mockResolvedValue({ ok: true })
  const w = signup({ ...mine, pending: 'n***@y***.test' })
  expect(w.text()).toContain('m***@x***.test')
  expect(w.text()).toContain('n***@y***.test')
  await press(w, 'Cancel change')
  expect(request).toHaveBeenCalledWith('DELETE', '/subscribe?pending=1', 't')
})
it('an address only given for news can be set up to recover', async () => {
  const w = signup({ ...mine, recovers: false })
  expect(w.text()).not.toContain('can recover this game')
  await press(w, 'Set up recovery')
  expect(w.find('input[type=email]').exists()).toBe(true)
})
it('warns before closing the page while a new link is only here', async () => {
  const w = mount(RecoverPage, opts({ token: 'k'.repeat(32) }))
  const closing = () => {
    const e = new Event('beforeunload', { cancelable: true })
    dispatchEvent(e)
    return e.defaultPrevented
  }
  request.mockResolvedValueOnce({ key: 'p', games })
  await press(w, 'Show my games')
  expect(closing()).toBe(false)
  request.mockResolvedValueOnce({ token: 'n'.repeat(32) })
  await press(w, 'Make new link')
  asking.value!.answer(true)
  await flushPromises()
  expect(closing()).toBe(true)
  w.unmount()
  expect(closing()).toBe(false)
})
it('a question goes away with its page', async () => {
  location.hash = '#/recover'
  const w = shallowMount(App)
  await nextTick()
  const answer = ask('Delete?', 'Delete')
  location.hash = ''
  dispatchEvent(new Event('hashchange'))
  expect(await Promise.race([answer, new Promise((f) => setTimeout(f, 200, 'still asking'))])).toBe(false)
  expect(asking.value).toBeNull()
  w.unmount()
})
