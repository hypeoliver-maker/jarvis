import { describe, expect, it, vi } from 'vitest'
import { gmailProvider, MAIL_PROVIDERS, sampleMessage } from './providers.js'
import { createMailStore } from './store.js'

const msg = (id, over = {}) => ({ id, from: 'Ann', subject: `Subject ${id}`, snippet: 'hello', t: 1000, ...over })
const fakeProvider = (batches) => {
  let call = 0
  return {
    id: 'fake', label: 'Fake', available: true,
    connect: vi.fn(async () => ({ ok: true })),
    disconnect: vi.fn(async () => {}),
    fetchUnread: vi.fn(async () => batches[Math.min(call++, batches.length - 1)]),
  }
}

describe('the Gmail placeholder', () => {
  it('is registered but unavailable, and never pretends to connect', async () => {
    expect(MAIL_PROVIDERS).toContain(gmailProvider)
    expect(gmailProvider.available).toBe(false)
    expect(await gmailProvider.connect()).toMatchObject({ ok: false, error: expect.stringMatching(/not available yet/) })
    expect(await gmailProvider.fetchUnread()).toEqual({ unread: 0, messages: [] })
  })

  it('the store reports that in state instead of throwing', async () => {
    const store = createMailStore()
    expect(store.getSnapshot()).toMatchObject({ providerId: 'gmail', available: false, status: 'disconnected', unread: 0 })
    await store.connect()
    expect(store.getSnapshot()).toMatchObject({ status: 'error', error: expect.stringMatching(/not available yet/) })
  })
})

describe('preview', () => {
  it('shows a labelled sample pop-up without changing the unread count', () => {
    const store = createMailStore({ now: () => 5 })
    store.preview()
    const { toasts, unread } = store.getSnapshot()
    expect(unread).toBe(0)
    expect(toasts).toHaveLength(1)
    expect(toasts[0]).toMatchObject({ sample: true, message: { from: 'Example Sender' } })
    store.dismissToast(toasts[0].id)
    expect(store.getSnapshot().toasts).toEqual([])
  })

  it('keeps at most three pop-ups, newest first', () => {
    const store = createMailStore()
    for (let i = 0; i < 5; i++) store.preview()
    const { toasts } = store.getSnapshot()
    expect(toasts).toHaveLength(3)
    expect(toasts[0].id > toasts[2].id || Number(toasts[0].id.split('-')[1]) > Number(toasts[2].id.split('-')[1])).toBe(true)
    store.clearToasts()
    expect(store.getSnapshot().toasts).toEqual([])
  })

  it('sample messages get unique ids', () => {
    expect(sampleMessage().id).not.toBe(sampleMessage().id)
  })
})

describe('a connected mailbox', () => {
  it('does not flood pop-ups on the first sync, then pops up only genuinely new unread mail', async () => {
    const provider = fakeProvider([
      { unread: 2, messages: [msg('a'), msg('b')] },
      { unread: 2, messages: [msg('a'), msg('b')] },
      { unread: 3, messages: [msg('c'), msg('a'), msg('b')] },
    ])
    const store = createMailStore({ provider })
    await store.connect()
    expect(store.getSnapshot()).toMatchObject({ status: 'connected', unread: 2 })
    expect(store.getSnapshot().toasts).toEqual([])

    await store.sync()
    expect(store.getSnapshot().toasts).toEqual([])
    await store.sync()
    const s = store.getSnapshot()
    expect(s.unread).toBe(3)
    expect(s.toasts.map((t) => t.message.id)).toEqual(['c'])
    expect(s.toasts[0].sample).toBe(false)
  })

  it('treats external text as plain, bounded text', async () => {
    const evil = msg('x', { from: 'A'.repeat(500), subject: '<img src=x onerror=alert(1)>\n\n   spaced', snippet: 'S'.repeat(999), url: 'javascript:alert(1)' })
    const store = createMailStore({ provider: fakeProvider([{ unread: 1, messages: [evil] }]) })
    await store.connect()
    const m = store.getSnapshot().messages[0]
    expect(m.from).toHaveLength(80)
    expect(m.snippet).toHaveLength(200)
    expect(m.subject).toBe('<img src=x onerror=alert(1)> spaced') // stays text: React renders it escaped
    expect(m.url).toBeNull() // only http(s) links survive
  })

  it('a failing sync keeps the last data, reports the error and returns false (so the poll loop backs off); abort is not an error', async () => {
    const provider = fakeProvider([{ unread: 1, messages: [msg('a')] }])
    const store = createMailStore({ provider })
    await store.connect()
    provider.fetchUnread.mockRejectedValueOnce(new Error('offline'))
    expect(await store.sync()).toBe(false)
    expect(store.getSnapshot()).toMatchObject({ unread: 1, error: 'offline' })
    provider.fetchUnread.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'AbortError' }))
    expect(await store.sync()).toBe(true)
  })

  it('disconnect clears everything and stops syncing', async () => {
    const provider = fakeProvider([{ unread: 1, messages: [msg('a')] }])
    const store = createMailStore({ provider })
    await store.connect()
    await store.disconnect()
    expect(store.getSnapshot()).toMatchObject({ status: 'disconnected', unread: 0, messages: [], toasts: [] })
    provider.fetchUnread.mockClear()
    await store.sync()
    expect(provider.fetchUnread).not.toHaveBeenCalled()
  })

  it('notifies subscribers of every change and stops after unsubscribe', () => {
    const store = createMailStore()
    const fn = vi.fn()
    const off = store.subscribe(fn)
    store.preview()
    expect(fn).toHaveBeenCalledTimes(1)
    off()
    store.preview()
    expect(fn).toHaveBeenCalledTimes(1)
  })
})
