import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createApp } from './app.js'
import type { BillingConfig } from './config.js'
import { Entitlements, type SubscriptionChange } from './entitlements.js'
import { FakeStripeGateway, StripeFailure } from './stripeGateway.js'

const START = Date.UTC(2027, 0, 1)
const day = (count: number) => new Date(START + count * 24 * 60 * 60 * 1000)
const origin = 'chrome-extension://ocglhjclnhfbgbccffinhioaangigioa'
const databases: DatabaseSync[] = []
/** Better Auth counts sign-ins by address, over every test. */
let addresses = 0
let logged: string[]

// Not selling: whoever has paid can manage that all the same.
const billing: BillingConfig = {
  checkoutTaxMode: 'managed_payments',
  fakeStripe: false,
  prices: { monthly: 'price_made_up_monthly', yearly: 'price_made_up_yearly' },
  sellingEnabled: false,
  stripeMode: 'test',
  webhookSecret: 'whsec_made_up',
}

async function makeServer({ hasStripe = true } = {}) {
  const stripe = new FakeStripeGateway()
  const db = new DatabaseSync(':memory:')
  databases.push(db)
  const time = { now: START }
  const clock = { now: () => new Date(time.now) }
  const mail: string[] = []
  const app = await createApp({
    clock,
    config: {
      authSecret: 'a'.repeat(32),
      billing,
      databasePath: ':memory:',
      nodeEnv: 'test',
      port: 3000,
      serverUrl: 'https://lander.example.com',
      trustAnyExtensionOrigin: false,
      trustedExtensionIds: ['ocglhjclnhfbgbccffinhioaangigioa'],
      trustProxyHeader: 'x-test-client-ip',
    },
    db,
    getClientAddress: (context) => new URL(context.req.url).hostname,
    mailer: {
      send: async ({ text }) => {
        mail.push(text)
      },
    },
    objectStore: {
      delete: async () => undefined,
      get: async () => undefined,
      list: async () => [],
      put: async () => undefined,
    },
    ...(hasStripe ? { stripe } : {}),
  })
  const entitlements = new Entitlements(db, clock)
  const open = async (token = '') => {
    const response = await app.request('/v1/billing/portal', {
      headers: { authorization: `Bearer ${token}`, origin },
      method: 'POST',
    })
    return [response.status, await response.json()]
  }
  const signIn = async (email = 'person@example.com') => {
    const clientIp = `198.51.100.${(addresses += 1)}`
    const post = (path: string, body: object) =>
      app.request(`/api/auth/${path}`, {
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', origin, 'x-test-client-ip': clientIp },
        method: 'POST',
      })
    await post('email-otp/send-verification-otp', { email, type: 'sign-in' })
    const otp = mail.at(-1)?.match(/\b\d{6}\b/)?.[0]
    const token = (await post('sign-in/email-otp', { email, otp })).headers.get('set-auth-token')
    const { id } = db.prepare('SELECT id FROM user WHERE email = ?').get(email) as { id: string }
    const subscribe = (over: Partial<SubscriptionChange> = {}) =>
      entitlements.record({
        accountId: id,
        cancelsAt: null,
        customerId: 'cus_1',
        endedAt: null,
        periodEnd: day(30),
        plan: 'monthly',
        refundedAt: null,
        status: 'active',
        subscriptionId: 'sub_1',
        ...over,
      })
    return { id, open: () => open(token ?? ''), subscribe }
  }
  return { entitlements, open, signIn, stripe, time }
}

const page = (customerId: string) => [200, { url: `https://billing.stripe.invalid/${customerId}` }]
const refusal = (status: number, error: string) => [status, { error }]

beforeEach(() => {
  // Better Auth goes by the real one.
  vi.useFakeTimers({ now: START, toFake: ['Date'] })
  logged = []
  for (const method of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...words) => {
      logged.push(words.map(String).join(' '))
    })
  }
})

afterEach(() => {
  for (const db of databases.splice(0)) db.close()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the portal', () => {
  it('opens for an account that pays, though selling is off', async () => {
    const { signIn, stripe } = await makeServer()
    const account = await signIn()
    account.subscribe()
    expect(await account.open()).toEqual(page('cus_1'))
    expect(stripe.portals).toEqual([
      { customerId: 'cus_1', returnUrl: 'https://lander.example.com/thanks' },
    ])
  })

  it.each([
    ['past due', { status: 'past_due' }],
    ['ended', { endedAt: day(1), status: 'ended' }],
    ['refunded', { refundedAt: day(1) }],
  ] as const)('opens for one that is %s', async (_name, over) => {
    const { signIn } = await makeServer()
    const account = await signIn()
    account.subscribe(over)
    expect(await account.open()).toEqual(page('cus_1'))
  })

  it.each([
    ['the one that is paid for over a later one that ended', { endedAt: day(1), status: 'ended' }],
    ['the one that is paid for over a later one that was refunded', { refundedAt: day(1) }],
    ['the later of two that are paid for', { periodEnd: day(10) }],
    ['the one that is paid for over one not paid yet', { status: 'incomplete' }],
  ] as const)('takes %s', async (_name, other) => {
    for (const isFirst of [true, false]) {
      const { signIn } = await makeServer()
      const account = await signIn()
      const [mine, theirs] = isFirst ? ['sub_1', 'sub_2'] : ['sub_2', 'sub_1']
      account.subscribe({ subscriptionId: mine })
      account.subscribe({
        customerId: 'cus_2',
        periodEnd: day(90),
        subscriptionId: theirs,
        ...other,
      })
      expect(await account.open()).toEqual(page('cus_1'))
    }
  })

  it('has nothing for an account that never paid, asks Stripe nothing, and shows no other', async () => {
    const { entitlements, signIn, stripe } = await makeServer()
    const payer = await signIn()
    payer.subscribe()
    const free = await signIn('free@example.com')
    expect(await free.open()).toEqual(refusal(404, 'no_billing_profile'))
    entitlements.grantComplimentary(free.id)
    expect(await free.open()).toEqual(refusal(404, 'no_billing_profile'))
    free.subscribe({ customerId: 'cus_2', status: 'incomplete', subscriptionId: 'sub_2' })
    expect(await free.open()).toEqual(refusal(404, 'no_billing_profile'))
    expect(stripe.portals).toEqual([])
  })

  it('refuses someone signed out, and a device that waits', async () => {
    const { open, signIn } = await makeServer()
    expect(await open()).toEqual(refusal(401, 'signed_out'))
    const account = await signIn()
    await signIn()
    await signIn()
    const waiting = await signIn()
    account.subscribe({ endedAt: day(1), status: 'ended' })
    expect(await waiting.open()).toEqual(refusal(403, 'device_limit'))
  })

  it('opens thirty times in any hour for each account', async () => {
    const { signIn, time } = await makeServer()
    const account = await signIn()
    account.subscribe()
    for (let count = 0; count < 30; count += 1) expect((await account.open())[0]).toBe(200)
    expect(await account.open()).toEqual(refusal(429, 'rate_limited'))
    const other = await signIn('other@example.com')
    other.subscribe({ customerId: 'cus_2', subscriptionId: 'sub_2' })
    expect(await other.open()).toEqual(page('cus_2'))
    time.now += 60 * 60 * 1000
    expect(await account.open()).toEqual(page('cus_1'))
  })

  it('says so when Stripe is not configured, or fails, and logs only how', async () => {
    const without = await (await makeServer({ hasStripe: false })).signIn()
    without.subscribe()
    expect(await without.open()).toEqual(refusal(503, 'billing_unavailable'))

    const { signIn, stripe } = await makeServer()
    const account = await signIn()
    account.subscribe()
    vi.spyOn(stripe, 'createPortalSession').mockRejectedValue(new StripeFailure(400))
    logged = []
    expect(await account.open()).toEqual(refusal(503, 'billing_unavailable'))
    expect(logged.join('\n')).toContain('HTTP_400')
    for (const secret of ['cus_1', account.id, 'person@']) {
      expect(logged.join('\n')).not.toContain(secret)
    }
  })
})
