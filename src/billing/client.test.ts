import { fakeBrowser } from 'wxt/testing/fake-browser'

import { AccountClient } from '@/account/account'
import { fallbackManifest } from '@/photos/manifest'
import { manifestCache } from '@/photos/storage'
import { SyncClient } from '@/sync/client'
import { fakeAccountServer } from '@/test/accountServer'

import { BillingClient } from './client'
import { type Entitlement, NO_ENTITLEMENT } from './shared/entitlement'

const EMAIL = 'person@example.com'
const PAID: Entitlement = { ...NO_ENTITLEMENT, plan: 'monthly', state: 'active' }
let server: ReturnType<typeof fakeAccountServer>
let account: AccountClient
let billing: BillingClient
let stops: (() => void)[]
const flush = () => vi.advanceTimersByTimeAsync(1)
const signIn = (email = EMAIL) =>
  fakeBrowser.storage.local.set({ account: { email, token: email } })
const keep = (entitlement: unknown, preview = false, email = EMAIL) =>
  fakeBrowser.storage.local.set({ entitlement: { email, entitlement, preview } })
const offer = (open: boolean) =>
  manifestCache.setValue({
    data: { ...fallbackManifest(), paid: { chrome: open } },
    etag: null,
    fetchedAt: Date.now(),
  })

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv('BROWSER', 'chrome')
  server = fakeAccountServer()
  account = new AccountClient({ fetch: server.fetch })
  billing = new BillingClient({ account })
  stops = [billing.start()]
})
afterEach(() => {
  stops.forEach((stop) => stop())
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

it.each(
  [false, true].flatMap((open) =>
    [false, true].flatMap((preview) =>
      [false, true].flatMap((signedIn) =>
        [
          { entitlement: NO_ENTITLEMENT, manage: false, paid: false },
          { entitlement: PAID, manage: true, paid: true },
          { entitlement: { ...PAID, state: 'past_due' as const }, manage: true, paid: true },
          { entitlement: { ...PAID, state: 'ended' as const }, manage: true, paid: false },
          { entitlement: { ...PAID, plan: 'complimentary' as const }, manage: false, paid: true },
          { entitlement: { ...PAID, plan: 'yearly' as const }, manage: true, paid: true },
        ].map((row) => ({ ...row, open, preview, signedIn })),
      ),
    ),
  ),
)('Offer: %j', async ({ entitlement, manage, open, paid, preview, signedIn }) => {
  await offer(open)
  if (signedIn) await signIn()
  await keep(entitlement, preview)
  await flush()
  expect(billing.state.offer).toEqual({
    manage: signedIn && manage,
    upgrade: signedIn ? !paid && (open || preview) : open,
  })
  expect(billing.state.capabilities?.paid).toBe(signedIn && paid)
  expect(billing.state.preview).toBe(signedIn && preview)
  expect(billing.state.signedIn).toBe(signedIn)
  expect(server.requests).toEqual([])
})

it('says unknown until a readable entitlement, and keeps the last good answer', async () => {
  await offer(true)
  await signIn()
  await flush()
  expect(billing.state.capabilities).toBeNull()
  // Whoever pays may be on a device that does not know it yet.
  expect(billing.state.offer.upgrade).toBe(false)
  server.answer = () => Response.json({ entitlement: PAID, preview: true })
  await billing.refresh()
  expect(billing.state.capabilities?.paid).toBe(true)
  for (const answer of [
    {},
    { entitlement: { ...PAID, v: 2 } },
    { entitlement: null },
    { entitlement: { state: 'ended' } },
    { entitlement: PAID },
  ]) {
    server.answer = () => Response.json(answer)
    await billing.refresh()
    expect(billing.state.entitlement).toEqual(PAID)
    expect(billing.state.preview).toBe(true)
  }
})

it('never shows another account, including an unreadable local value', async () => {
  await signIn()
  await keep(PAID)
  await flush()
  await signIn('other@example.com')
  await flush()
  expect(billing.state.entitlement).toBeNull()
  await keep({ ...PAID, v: 2 }, false, 'other@example.com')
  await flush()
  expect(billing.state.entitlement).toBeNull()
})

it.each(['sign-out', 'other-account'])('drops a refresh answered after %s', async (change) => {
  await signIn()
  let answer!: (response: Response) => void
  server.answer = () =>
    new Promise((resolve) => {
      answer = resolve
    })
  const request = billing.refresh()
  await flush()
  if (change === 'sign-out') await fakeBrowser.storage.local.remove('account')
  else await signIn('other@example.com')
  await flush()
  answer(Response.json({ entitlement: PAID, preview: true }))
  await request
  expect(billing.state.capabilities?.paid).not.toBe(true)
  expect(await fakeBrowser.storage.local.get('entitlement')).toEqual({})
})

it('keeps nothing of another account once a new one signs in', async () => {
  stops.splice(0).forEach((stop) => stop())
  await fakeBrowser.storage.local.set({ account: { email: 'other@example.com', staleToken: 'x' } })
  await keep(PAID, true, 'other@example.com')
  expect(await account.verify(EMAIL, '123456')).toMatchObject({ ok: true })
  expect(await fakeBrowser.storage.local.get('entitlement')).toEqual({})
})

it('makes no request signed out or without Firefox consent', async () => {
  await billing.refresh()
  await signIn()
  vi.stubEnv('BROWSER', 'firefox')
  await billing.refresh()
  expect(server.requests).toEqual([])
})

it('has no entitlement on a device waiting for a place', async () => {
  await signIn()
  await keep(PAID)
  server.answer = ({ path }) =>
    path === '/v1/me' ? Response.json({ entitlement: PAID, pending: true }) : undefined
  await account.refresh()
  await flush()
  expect(billing.state.entitlement).toBeNull()
  const count = server.requests.length
  await billing.refresh()
  expect(server.requests).toHaveLength(count)
  expect(await fakeBrowser.storage.local.get('entitlement')).toEqual({})
})

it('sync reads in full after updating with a tag but no entitlement; a later 304 keeps it', async () => {
  await signIn()
  await fakeBrowser.storage.local.set({
    sync: { email: EMAIL, known: {}, refused: {}, tag: 'one.0', v: 1 },
    'sync-choice': { email: EMAIL, state: 'complete', v: 1 },
  })
  let back = () => {}
  const sync = new SyncClient({
    account,
    lock: (run) => run(),
    page: (on) => {
      back = on.back
      return () => {}
    },
  })
  stops.push(sync.start())
  await flush()
  expect(server.of('GET', '/v1/sync')[0]?.headers.has('if-none-match')).toBe(false)
  expect(billing.state.entitlement).toEqual(NO_ENTITLEMENT)
  await vi.advanceTimersByTimeAsync(30_000)
  back()
  await flush()
  expect(server.of('GET', '/v1/sync').at(-1)?.headers.get('if-none-match')).toBe('"one.0"')
  expect(billing.state.entitlement).toEqual(NO_ENTITLEMENT)
})

it.each(['signOut', 'deleteAccount', 'revoked', 'pending'] as const)(
  'clears kept billing on %s even with no billing view open',
  async (action) => {
    stops.forEach((stop) => stop())
    stops = []
    await signIn()
    await keep(PAID)
    await fakeBrowser.storage.local.set({
      checkoutPending: { email: EMAIL, kind: 'checkout', until: Date.now() + 10000 },
    })
    if (action === 'revoked') {
      server.answer = () => Response.json({ error: 'signed_out' }, { status: 401 })
      await account.refresh()
    } else if (action === 'pending') {
      server.answer = ({ path }) =>
        path === '/v1/me' ? Response.json({ pending: true }) : undefined
      await account.refresh()
    } else await account[action]()
    expect(await fakeBrowser.storage.local.get(['entitlement', 'checkoutPending'])).toEqual({})
  },
)

it.each([
  [403, 'selling_off', 'selling-off'],
  [409, 'already_subscribed', 'already-subscribed'],
  [403, 'device_limit', 'pending-device'],
  [401, 'signed_out', 'signed-out'],
  [429, 'rate_limited', 'too-many-tries'],
  [503, 'billing_unavailable', 'unavailable'],
  [404, 'no_billing_profile', 'no-billing-profile'],
  [500, 'unknown', 'unavailable'],
] as const)('names billing error %s %s', async (status, error, expected) => {
  await signIn()
  server.answer = () => Response.json({ error }, { status })
  expect(await billing.startCheckout('monthly')).toEqual({ error: expected, ok: false })
})

it('names network failures and makes no billing request signed out or without consent', async () => {
  expect(await billing.startCheckout('monthly')).toEqual({ error: 'signed-out', ok: false })
  await signIn()
  vi.stubEnv('BROWSER', 'firefox')
  expect(await billing.openPortal()).toEqual({ error: 'signed-out', ok: false })
  expect(server.requests).toEqual([])
  vi.stubEnv('BROWSER', 'chrome')
  server.answer = () => {
    throw new TypeError('offline')
  }
  expect(await billing.startCheckout('yearly')).toEqual({ error: 'network', ok: false })
})

it.each([
  'http://checkout.stripe.com/pay',
  'https://stripe.com.evil.test/pay',
  'https://evilstripe.com/pay',
  'javascript:alert(1)',
  '//stripe.com/pay',
  'https://stripe.com@evil.test/pay',
  'https://user@stripe.com/pay',
  'https://checkout.stripe.com:8443/pay',
  'not a url',
  null,
])('refuses an unsafe billing address: %s', async (url) => {
  await signIn()
  const open = vi.spyOn(fakeBrowser.tabs, 'create')
  server.answer = () => Response.json({ url })
  expect(await billing.startCheckout('monthly')).toEqual({ error: 'unavailable', ok: false })
  expect(open).not.toHaveBeenCalled()
  expect(await fakeBrowser.storage.local.get('checkoutPending')).toEqual({})
})

it.each(['https://stripe.com/pay', 'https://checkout.stripe.com/pay'])(
  'opens %s once for two clicks',
  async (url) => {
    await signIn()
    const open = vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({} as never)
    server.answer = () => Response.json({ url })
    expect(
      await Promise.all([billing.startCheckout('yearly'), billing.startCheckout('yearly')]),
    ).toEqual([{ ok: true }, { ok: true }])
    expect(server.of('POST', '/v1/billing/checkout').map((request) => request.body)).toEqual([
      { plan: 'yearly' },
    ])
    expect(open).toHaveBeenCalledExactlyOnceWith({ url })
    expect(billing.state.checkout.waiting).toBe(true)
  },
)

it('opens the portal with an empty JSON body even with the Offer closed', async () => {
  await signIn()
  await keep(PAID)
  const open = vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({} as never)
  server.answer = () => Response.json({ url: 'https://billing.stripe.com/session' })
  expect(await billing.openPortal()).toEqual({ ok: true })
  expect(server.of('POST', '/v1/billing/portal')[0]?.body).toEqual({})
  expect(open).toHaveBeenCalledExactlyOnceWith({ url: 'https://billing.stripe.com/session' })
})

it('drops the checkout address when signing out while it is on its way', async () => {
  await signIn()
  const open = vi.spyOn(fakeBrowser.tabs, 'create')
  let answer!: (response: Response) => void
  server.answer = () =>
    new Promise((resolve) => {
      answer = resolve
    })
  const request = billing.startCheckout('monthly')
  await flush()
  await fakeBrowser.storage.local.remove('account')
  answer(Response.json({ url: 'https://checkout.stripe.com/session' }))
  expect(await request).toEqual({ error: 'signed-out', ok: false })
  expect(open).not.toHaveBeenCalled()
})

const visibility = async (state: 'hidden' | 'visible') => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  document.dispatchEvent(new Event('visibilitychange'))
  await flush()
}
const openCheckout = async () => {
  await signIn()
  vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({} as never)
  server.answer = ({ method }) =>
    method === 'POST' ? Response.json({ url: 'https://checkout.stripe.com/session' }) : undefined
  await billing.startCheckout('monthly')
  await flush()
}
const me = () => server.of('GET', '/v1/me').length

it('asks immediately on returning after checkout, even inside sync’s 30 seconds, in either tab', async () => {
  const second = new BillingClient({ account: new AccountClient({ fetch: server.fetch }) })
  stops.push(second.start())
  await openCheckout()
  expect(second.state.checkout.waiting).toBe(true)
  await visibility('hidden')
  expect(me()).toBe(0)
  await visibility('visible')
  expect(me()).toBe(2)
  expect(billing.state.checkout.waiting).toBe(true)
})

it('asks faster then slower only while a dialog waits, ending after three minutes', async () => {
  await openCheckout()
  const end = billing.watchCheckout()
  await flush()
  expect(me()).toBe(1)
  await vi.advanceTimersByTimeAsync(3_000)
  expect(me()).toBe(2)
  await vi.advanceTimersByTimeAsync(27_000)
  const atThirty = me()
  expect(atThirty).toBe(11)
  await vi.advanceTimersByTimeAsync(14_000)
  expect(me()).toBe(atThirty)
  await vi.advanceTimersByTimeAsync(1_000)
  expect(me()).toBe(atThirty + 1)
  await vi.advanceTimersByTimeAsync(135_000)
  const atEnd = me()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(me()).toBe(atEnd)
  end()
})

it.each(['hidden', 'paid', 'dialog', 'signed-out'] as const)(
  'stops asking when %s',
  async (reason) => {
    await openCheckout()
    const end = billing.watchCheckout()
    await flush()
    if (reason === 'hidden') await visibility('hidden')
    if (reason === 'paid') await keep(PAID)
    if (reason === 'dialog') end()
    if (reason === 'signed-out') await fakeBrowser.storage.local.remove('account')
    await flush()
    const count = me()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(me()).toBe(count)
    if (reason === 'paid' || reason === 'signed-out')
      expect(billing.state.checkout.waiting).toBe(false)
    end()
  },
)

it('expires the pending checkout after thirty minutes, in all tabs', async () => {
  await openCheckout()
  const second = new BillingClient({ account: new AccountClient({ fetch: server.fetch }) })
  stops.push(second.start())
  await flush()
  await vi.advanceTimersByTimeAsync(30 * 60_000)
  expect(billing.state.checkout.waiting).toBe(false)
  expect(second.state.checkout.waiting).toBe(false)
  await visibility('hidden')
  await visibility('visible')
  expect(me()).toBe(0)
})

it('refreshes after the portal but never polls it', async () => {
  await signIn()
  await keep(PAID)
  vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({} as never)
  server.answer = ({ method }) =>
    method === 'POST'
      ? Response.json({ url: 'https://billing.stripe.com/session' })
      : Response.json({ entitlement: PAID })
  await billing.openPortal()
  expect(billing.state.checkout.waiting).toBe(false)
  const end = billing.watchCheckout()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(me()).toBe(0)
  await visibility('hidden')
  await visibility('visible')
  expect(me()).toBe(1)
  expect(billing.state.checkout.waiting).toBe(false)
  end()
})

it('uses the fake server’s billing routes and keeps Entitlement out of browser sync', async () => {
  await signIn()
  vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({} as never)
  expect(await billing.startCheckout('monthly')).toEqual({ error: 'selling-off', ok: false })
  server.setBilling({ entitlement: NO_ENTITLEMENT, preview: true })
  expect(await billing.startCheckout('monthly')).toEqual({ ok: true })
  expect(await billing.openPortal()).toEqual({ error: 'no-billing-profile', ok: false })
  server.setBilling({ entitlement: PAID, preview: true })
  await billing.refresh()
  expect(billing.state.entitlement).toEqual(PAID)
  expect(await billing.startCheckout('yearly')).toEqual({ error: 'already-subscribed', ok: false })
  expect(await billing.openPortal()).toEqual({ ok: true })
  expect(await fakeBrowser.storage.sync.get(null)).toEqual({})
})

it('retains a locally observed good entitlement when an unreadable value arrives', async () => {
  await signIn()
  await keep(PAID)
  await flush()
  await keep({ ...PAID, v: 2 })
  await flush()
  expect(billing.state.entitlement).toEqual(PAID)
  await fakeBrowser.storage.local.remove('entitlement')
  await flush()
  expect(billing.state.entitlement).toBeNull()
})

it('does not expire a paid plan offline, even long after its period end', async () => {
  await signIn()
  await keep({ ...PAID, periodEnd: '2020-01-01T00:00:00Z' })
  await flush()
  server.answer = () => {
    throw new TypeError('offline')
  }
  await vi.advanceTimersByTimeAsync(365 * 24 * 60 * 60_000)
  await billing.refresh()
  expect(billing.state.capabilities?.paid).toBe(true)
})

it('a pending device signed out in another tab becomes signed out, with the switch’s Offer', async () => {
  await offer(true)
  await signIn()
  server.pending = true
  await account.refresh()
  await flush()
  expect(await billing.startCheckout('monthly')).toEqual({ error: 'pending-device', ok: false })
  await fakeBrowser.storage.local.remove('account')
  await flush()
  expect(billing.state.capabilities?.paid).toBe(false)
  expect(billing.state.offer.upgrade).toBe(true)
})

it('hands a changed entitlement and preview from sync to every tab without a me request', async () => {
  await signIn()
  let back = () => {}
  const sync = new SyncClient({
    account,
    lock: (run) => run(),
    page: (on) => {
      back = on.back
      return () => {}
    },
  })
  const other = new BillingClient({ account: new AccountClient({ fetch: server.fetch }) })
  stops.push(sync.start(), other.start())
  await flush()
  server.setBilling({ entitlement: PAID, preview: true })
  await vi.advanceTimersByTimeAsync(30_000)
  back()
  await flush()
  for (const tab of [billing, other]) {
    expect(tab.state.entitlement).toEqual(PAID)
    expect(tab.state.preview).toBe(true)
  }
  expect(me()).toBe(0)
  await fakeBrowser.storage.local.remove('account')
  await flush()
  for (const tab of [billing, other]) expect(tab.state.capabilities?.paid).toBe(false)
})

it('a sync answer on its way when another account signs in is dropped', async () => {
  await signIn()
  let answer!: (response: Response) => void
  server.answer = ({ path }) =>
    path === '/v1/sync'
      ? new Promise((resolve) => {
          answer = resolve
        })
      : undefined
  const sync = new SyncClient({ account, lock: (run) => run(), page: () => () => {} })
  stops.push(sync.start())
  await flush()
  await fakeBrowser.storage.local.remove('account')
  answer(
    Response.json({ entitlement: PAID, icons: [], items: {}, preview: true, rev: 0, tag: 'paid' }),
  )
  await flush()
  expect(await fakeBrowser.storage.local.get('entitlement')).toEqual({})
  expect(billing.state.capabilities?.paid).toBe(false)
})

it('one dialog closing does not stop a second, but closing both does', async () => {
  await openCheckout()
  const one = billing.watchCheckout()
  const two = billing.watchCheckout()
  await flush()
  one()
  const before = me()
  await vi.advanceTimersByTimeAsync(3_000)
  expect(me()).toBe(before + 1)
  two()
  const after = me()
  await vi.advanceTimersByTimeAsync(30_000)
  expect(me()).toBe(after)
})

it('hiding the tab before a dialog watches makes no request; returning asks at once', async () => {
  await openCheckout()
  await visibility('hidden')
  const end = billing.watchCheckout()
  await vi.advanceTimersByTimeAsync(20_000)
  expect(me()).toBe(0)
  await visibility('visible')
  expect(me()).toBe(1)
  end()
})

it('says when a refresh finds that the device waits for a place', async () => {
  await signIn()
  server.pending = true
  expect(await billing.refresh()).toEqual({ error: 'pending-device', ok: false })
})

it('pending checkout expires even with a dialog still waiting', async () => {
  await openCheckout()
  await vi.advanceTimersByTimeAsync(29 * 60_000)
  const end = billing.watchCheckout()
  await vi.advanceTimersByTimeAsync(60_000)
  const count = me()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(me()).toBe(count)
  expect(billing.state.checkout.waiting).toBe(false)
  end()
})

it('names refresh failures without changing the last good plan', async () => {
  expect(await billing.refresh()).toEqual({ error: 'signed-out', ok: false })
  await signIn()
  await keep(PAID)
  await flush()
  server.answer = () => {
    throw new TypeError('offline')
  }
  expect(await billing.refresh()).toEqual({ error: 'network', ok: false })
  expect(billing.state.capabilities?.paid).toBe(true)
  server.answer = () => Response.json({ error: 'rate_limited' }, { status: 429 })
  expect(await billing.refresh()).toEqual({ error: 'too-many-tries', ok: false })
  expect(billing.state.capabilities?.paid).toBe(true)
})
