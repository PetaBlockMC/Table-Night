import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const request = vi.hoisted(() => vi.fn())
vi.mock('../../src/lib/api', async (original) => ({ ...(await original<object>()), api: request }))
import PassImage from '../../src/components/PassImage.vue'
import { renewPass, startPass } from '../../src/lib/pass'

const MINUTE = 60_000
const image = (id = 'p'.repeat(32)) => mount(PassImage, { props: { id }, attrs: { alt: 'Map', width: 800 } })
const fails = async (w: VueWrapper) => {
  await w.get('img').trigger('error')
  await flushPromises()
}
const answer = (status: number) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status })),
  )
let stop = () => {}
beforeEach(() => {
  answer(404)
  request.mockReset()
  request.mockResolvedValue({ ok: true })
})
afterEach(() => {
  stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the pass', () => {
  it('renews every 45 minutes until stopped', () => {
    vi.useFakeTimers()
    stop = startPass('key')
    vi.advanceTimersByTime(44 * MINUTE)
    expect(request).toHaveBeenCalledTimes(0)
    vi.advanceTimersByTime(MINUTE)
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('renews again, and not once stopped', async () => {
    vi.useFakeTimers()
    stop = startPass('key')
    await vi.advanceTimersByTimeAsync(90 * MINUTE)
    expect(request).toHaveBeenCalledTimes(2)
    stop()
    await vi.advanceTimersByTimeAsync(90 * MINUTE)
    expect(request).toHaveBeenCalledTimes(2)
    expect(await renewPass()).toBe(false)
  })
  it("leaves a newer page's pass running", async () => {
    const old = startPass('old')
    stop = startPass('new')
    old()
    expect(await renewPass()).toBe(true)
    expect(request).toHaveBeenLastCalledWith('GET', '/pass', 'new')
  })
  it("doesn't take an older page's renewal for its own", async () => {
    startPass('old')
    request.mockReturnValueOnce(new Promise(() => {}))
    void renewPass()
    stop = startPass('new')
    expect(await renewPass()).toBe(true)
    expect(request).toHaveBeenLastCalledWith('GET', '/pass', 'new')
  })
})

describe('a picture', () => {
  it('shares one renewal', async () => {
    stop = startPass('key')
    const all = Array.from({ length: 30 }, () => image()),
      before = all.map((w) => w.get('img').element)
    await Promise.all(all.map((w) => w.get('img').trigger('error')))
    await flushPromises()
    expect(request.mock.calls).toEqual([['GET', '/pass', 'key']])
    all.forEach((w, i) => {
      expect(w.get('img').element).not.toBe(before[i])
      expect(w.get('img').attributes()).toMatchObject({ src: `/i/${'p'.repeat(32)}`, alt: 'Map', width: '800' })
      expect(w.emitted('gone')).toBeUndefined()
    })
  })
  it('gives up after one retry', async () => {
    stop = startPass('key')
    const w = image()
    await fails(w)
    expect(w.emitted('gone')).toBeUndefined()
    await fails(w)
    expect(w.emitted('gone')).toHaveLength(1)
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('offers another try if renewal fails', async () => {
    stop = startPass('key')
    request.mockRejectedValueOnce(new Error('offline'))
    const w = image()
    await fails(w)
    expect(w.emitted('gone')).toBeUndefined()
    expect(w.find('img').exists()).toBe(false)
    expect(w.text()).toContain("Couldn't load this picture.")
    expect(w.get('button').attributes('type')).toBe('button')
    expect(w.get('button').text()).toBe('Try again')
    await w.get('button').trigger('click')
    await flushPromises()
    expect(w.find('img').exists()).toBe(true)
    expect(request).toHaveBeenCalledTimes(2)
  })
  it.each([429, 500, 200, 0])('only says gone for a 404, not %i', async (status) => {
    stop = startPass('key')
    answer(status || 404)
    if (!status) vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    const w = image()
    await fails(w)
    await fails(w)
    expect(fetch).toHaveBeenCalledWith(`/i/${'p'.repeat(32)}`, { method: 'HEAD' })
    expect(w.emitted('gone')).toBeUndefined()
    expect(w.text()).toContain("Couldn't load this picture.")
  })
  it('starts again for another picture', async () => {
    stop = startPass('key')
    const w = image()
    await fails(w)
    await w.setProps({ id: 'q'.repeat(32) })
    await fails(w)
    expect(w.emitted('gone')).toBeUndefined()
    expect(w.get('img').attributes('src')).toBe(`/i/${'q'.repeat(32)}`)
    expect(request).toHaveBeenCalledTimes(2)
  })
  it('may renew again after it has loaded', async () => {
    stop = startPass('key')
    const w = image()
    await fails(w)
    await w.get('img').trigger('load')
    await fails(w)
    expect(w.emitted('gone')).toBeUndefined()
  })
})
