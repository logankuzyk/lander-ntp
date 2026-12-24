import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createApp } from './app.js'
import type { BillingConfig } from './config.js'
import { Entitlements } from './entitlements.js'
import { FakeStripeGateway, StripeFailure } from './stripeGateway.js'

const EMAIL = 'person@example.com'
const PATH = '/v1/billing/checkout'
const MINUTE = 60 * 1000
const START = Date.UTC(2027, 0, 1)
const origin = 'chrome-extension://ocglhjclnhfbgbccffinhioaangigioa'
const databases: DatabaseSync[] = []
/** Better Auth counts sign-ins by address, over every test. */
let addresses = 0

const selling: BillingConfig = {
  checkoutTaxMode: 'managed_payments',
  fakeStripe: false,
  prices: { monthly: 'price_made_up_monthly', yearly: 'price_made_up_yearly' },
  sellingEnabled: true,
  stripeMode: 'test',
}

async function makeServer(billing: BillingConfig | null = selling) {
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
      ...(billing ? { billing } : {}),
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
    ...(billing?.prices ? { stripe } : {}),
  })

  const signIn = async (email = EMAIL) => {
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
    const send = (body: string) =>
      app.request(PATH, {
        body,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', origin },
        method: 'POST',
      })
    return { buy: (plan: unknown = 'yearly') => send(JSON.stringify({ plan })), id, send }
  }
  return { app, entitlements: new Entitlements(db, clock), signIn, stripe, time }
}

/** The status and the reason, as one line. */
async function answer(request: Promise<Response> | Response): Promise<string> {
  const response = await request
  const { error } = (await response.json()) as { error?: string }
  return `${response.status} ${error ?? 'ok'}`
}

let logged: string[]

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

describe('starting a checkout', () => {
  it('refuses for the first reason that holds, in order', async () => {
    const { app, entitlements, signIn, stripe, time } = await makeServer({
      ...selling,
      sellingEnabled: false,
    })
    const account = await signIn()
    await signIn()
    await signIn()
    const waiting = await signIn()
    entitlements.markPreview(account.id)
    for (let count = 0; count < 10; count += 1) {
      expect(await answer(account.buy())).toBe('200 ok')
    }
    entitlements.unmarkPreview(account.id)
    const checkout = vi.spyOn(stripe, 'createCheckoutSession')
    checkout.mockRejectedValue(new StripeFailure(500))

    // Every reason holds at first, and each line takes the first of them away.
    expect(await answer(app.request(PATH, { method: 'POST' }))).toBe('401 signed_out')
    expect(await answer(waiting.buy('weekly'))).toBe('403 device_limit')
    // Only now, as a plan lets the waiting device in.
    entitlements.grantComplimentary(account.id)
    expect(await answer(account.buy('weekly'))).toBe('403 selling_off')
    entitlements.markPreview(account.id)
    expect(await answer(account.buy('weekly'))).toBe('422 bad_plan')
    expect(await answer(account.buy())).toBe('409 already_subscribed')
    entitlements.revokeComplimentary(account.id)
    expect(await answer(account.buy())).toBe('429 rate_limited')
    expect(checkout).not.toHaveBeenCalled()
    time.now += 60 * MINUTE
    expect(await answer(account.buy())).toBe('503 billing_unavailable')
    checkout.mockRestore()
    expect(await answer(account.buy())).toBe('200 ok')
  })

  it('answers with the address of the session and nothing else', async () => {
    const { signIn } = await makeServer()
    const response = await (await signIn()).buy()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ url: expect.stringMatching(/^https:\/\//) })
  })

  it('sells to a preview account alone while selling is off', async () => {
    const { entitlements, signIn } = await makeServer({ ...selling, sellingEnabled: false })
    const preview = await signIn('preview@example.com')
    const free = await signIn()
    entitlements.markPreview(preview.id)
    expect(await answer(preview.buy())).toBe('200 ok')
    expect(await answer(free.buy())).toBe('403 selling_off')
  })

  it.each([
    ['no JSON', 'monthly'],
    ['nothing', ''],
    ['null', 'null'],
    ['no plan', '{}'],
    ['a complimentary plan', '{"plan":"complimentary"}'],
    ['a name every object has', '{"plan":"toString"}'],
    ['a list', '{"plan":["monthly"]}'],
  ])('takes %s for no plan', async (_name, body) => {
    const { signIn } = await makeServer()
    expect(await answer((await signIn()).send(body))).toBe('422 bad_plan')
  })

  it.each([
    ['active', '409 already_subscribed'],
    ['past_due', '409 already_subscribed'],
    ['ended', '200 ok'],
    ['incomplete', '200 ok'],
  ] as const)('to an account whose subscription is %s, answers %s', async (status, expected) => {
    const { entitlements, signIn } = await makeServer()
    const account = await signIn()
    entitlements.record({
      accountId: account.id,
      cancelsAt: null,
      customerId: 'cus_1',
      endedAt: status === 'ended' ? new Date(START) : null,
      periodEnd: null,
      plan: 'monthly',
      refundedAt: null,
      status,
      subscriptionId: 'sub_1',
    })
    expect(await answer(account.buy())).toBe(expected)
  })

  it('allows each account ten sessions in any hour', async () => {
    const { signIn, time } = await makeServer()
    const account = await signIn()
    const other = await signIn('other@example.com')
    expect(await answer(account.buy())).toBe('200 ok')
    time.now += 30 * MINUTE
    // At once, so any of them may be the one too many.
    const many = await Promise.all(Array.from({ length: 10 }, () => answer(account.buy())))
    expect(many.filter((line) => line === '200 ok')).toHaveLength(9)
    expect(many.filter((line) => line === '429 rate_limited')).toHaveLength(1)
    expect(await answer(other.buy())).toBe('200 ok')
    time.now += 30 * MINUTE - 1
    expect(await answer(account.buy())).toBe('429 rate_limited')
    time.now += 1
    expect(await answer(account.buy())).toBe('200 ok')
    expect(await answer(account.buy())).toBe('429 rate_limited')
  })

  it.each([
    ['no prices', { ...selling, prices: undefined, sellingEnabled: false }],
    ['no settings at all', null],
  ])('sells nothing with %s, to a preview account neither', async (_name, billing) => {
    const { entitlements, signIn } = await makeServer(billing)
    const account = await signIn()
    expect(await answer(account.buy())).toBe('403 selling_off')
    entitlements.markPreview(account.id)
    expect(await answer(account.buy())).toBe('503 billing_unavailable')
  })

  it('logs the kind of failure, and nothing of who asked', async () => {
    const { signIn, stripe } = await makeServer()
    const account = await signIn()
    logged = []
    vi.spyOn(stripe, 'createCheckoutSession').mockRejectedValue(new StripeFailure(402))
    const response = await account.buy()
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'billing_unavailable' })
    const log = logged.join('\n')
    expect(log).toContain('StripeFailure HTTP_402')
    expect(log).not.toContain(EMAIL)
    expect(log).not.toContain(account.id)
  })
})

describe('the session', () => {
  const session = (accountId: string, price: string) => ({
    cancel_url: 'https://lander.example.com/pricing',
    client_reference_id: accountId,
    customer_email: EMAIL,
    expires_at: (START + 36 * MINUTE) / 1000,
    line_items: [{ price, quantity: 1 }],
    mode: 'subscription',
    subscription_data: { metadata: { accountId } },
    success_url: 'https://lander.example.com/thanks',
  })

  // `toStrictEqual` on the whole, as Stripe refuses a session with a field Managed Payments bars.
  it.each([
    ['managed_payments', 'monthly', { managed_payments: { enabled: true } }],
    ['managed_payments', 'yearly', { managed_payments: { enabled: true } }],
    ['stripe_tax', 'monthly', { automatic_tax: { enabled: true } }],
    ['stripe_tax', 'yearly', { automatic_tax: { enabled: true } }],
  ] as const)('with %s, for %s, has these fields alone', async (checkoutTaxMode, plan, tax) => {
    const { signIn, stripe } = await makeServer({ ...selling, checkoutTaxMode })
    const account = await signIn()
    await account.buy(plan)
    expect(stripe.sessions.map(({ params }) => params)).toStrictEqual([
      { ...session(account.id, `price_made_up_${plan}`), ...tax },
    ])
  })

  it('closes no sooner than Stripe allows, and is the same to the letter while the key is', async () => {
    const { signIn, stripe, time } = await makeServer()
    const account = await signIn()
    await account.buy()
    time.now += 5 * MINUTE - 1
    await account.buy()
    const [first, last] = stripe.sessions
    expect(last).toStrictEqual(first)
    expect(Number(last?.params.expires_at) * 1000 - time.now).toBeGreaterThan(31 * MINUTE)
  })

  it('is the same one for five minutes, for one account and plan', async () => {
    const { signIn, stripe, time } = await makeServer()
    const account = await signIn()
    const other = await signIn('other@example.com')
    const url = async (response: Promise<Response> | Response) =>
      ((await (await response).json()) as { url: string }).url
    const first = await url(account.buy())
    time.now += 5 * MINUTE - 1
    expect(await url(account.buy())).toBe(first)
    const rest = [await url(account.buy('monthly')), await url(other.buy())]
    time.now += 1
    rest.push(await url(account.buy()))

    expect(new Set([first, ...rest]).size).toBe(4)
    const keys = stripe.sessions.map(({ idempotencyKey }) => idempotencyKey)
    expect(keys[1]).toBe(keys[0])
    expect(new Set(keys).size).toBe(4)
    expect(keys.join()).not.toContain('@')
  })
})
