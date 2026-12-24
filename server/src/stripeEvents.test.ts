import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import Stripe from 'stripe'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { deleteAccount } from './accounts.js'
import { createApp } from './app.js'
import type { BillingConfig } from './config.js'
import { Entitlements } from './entitlements.js'
import { createStripeAdapter } from './stripeGateway.js'

const PATH = '/v1/stripe/webhook'
const EMAIL = 'person@example.com'
// Made up, and shaped like no real ones.
const KEY = 'sk_test_made_up'
const SECRET = 'whsec_made_up'
const DAY = 24 * 60 * 60 * 1000
const START = Date.UTC(2027, 0, 1)
const origin = 'chrome-extension://ocglhjclnhfbgbccffinhioaangigioa'
const databases: DatabaseSync[] = []
/** Better Auth counts sign-ins by address, over every test. */
let addresses = 0

const day = (count: number) => new Date(START + count * DAY)
const iso = (count: number) => day(count).toISOString()
const seconds = (count: number) => day(count).getTime() / 1000

const selling: BillingConfig = {
  checkoutTaxMode: 'managed_payments',
  fakeStripe: false,
  prices: { monthly: 'price_made_up_monthly', yearly: 'price_made_up_yearly' },
  sellingEnabled: true,
  stripeMode: 'test',
  webhookSecret: SECRET,
}

const fixture = <T>(name: string): T =>
  JSON.parse(readFileSync(new URL(`../test/stripe/${name}.json`, import.meta.url), 'utf8')) as T

type Payment = { charge: Stripe.Charge; invoice: Stripe.Invoice }

/** Stripe's side of the network: the objects as they are now, and only what was asked to expand. */
class StripeInMemory {
  readonly asked: string[] = []
  readonly disputes: Stripe.Dispute[] = []
  readonly payments: Payment[] = []
  readonly refunds: Stripe.Refund[] = []
  readonly subscriptions = new Map<string, Stripe.Subscription>()
  cancel(subscription: Stripe.Subscription, at = Date.now() / 1000) {
    Object.assign(subscription, { canceled_at: at, ended_at: at, status: 'canceled' })
  }

  dispute({ charge }: Payment, status: string): Stripe.Dispute {
    charge.disputed = true
    const dispute = {
      ...fixture<Stripe.Dispute>('dispute'),
      charge: charge.id,
      payment_intent: charge.payment_intent,
      status,
    }
    this.disputes.push(dispute)
    return dispute
  }

  readonly fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    const line = `${init?.method} ${url.pathname.replace('/v1/', '')}`
    this.asked.push(line)
    // Read before the wait, as an answer that is late on its way is.
    const answer = this.answer(line, url.searchParams)
    return (await this.hook(line)) ?? answer
  }

  /** What a request does before it is answered, such as fail or wait. */
  hook: (line: string) => Promise<Response | void> | Response | void = () => undefined

  /** A paid invoice for a period, in days from the start. */
  pay(subscriptionId: string, from: number, to: number, proration = false): Payment {
    const number = this.payments.length + 1
    const charge = fixture<Stripe.Charge>('charge')
    charge.id = `ch_${number}`
    charge.payment_intent = `pi_${number}`
    const invoice = fixture<Stripe.Invoice>('invoice')
    invoice.id = `in_${number}`
    invoice.parent!.subscription_details!.subscription = subscriptionId
    const [line] = invoice.lines.data
    line!.period = { end: seconds(to), start: seconds(from) }
    line!.parent!.subscription_item_details!.proration = proration
    const payment = { charge, invoice }
    this.payments.unshift(payment)
    return payment
  }

  refund({ charge }: Payment, amount: number, onDay: number) {
    charge.amount_refunded += amount
    charge.refunded = charge.amount_refunded >= charge.amount
    this.refunds.unshift({
      ...fixture<Stripe.Refund>('refund'),
      amount,
      charge: charge.id,
      created: seconds(onDay),
      id: `re_${this.refunds.length + 1}`,
    })
  }

  /** An active one, for a month that is paid. */
  subscribe(accountId: string | null, id = 'sub_1'): Stripe.Subscription {
    const subscription = fixture<Stripe.Subscription>('subscription')
    subscription.id = id
    subscription.metadata = accountId ? { accountId } : {}
    this.subscriptions.set(id, subscription)
    this.pay(id, 0, 31)
    return subscription
  }

  private answer(line: string, query: URLSearchParams): Response {
    const [method, path = ''] = line.split(' ')
    const [resource, id] = path.split('/')
    const expands = (name: string) =>
      [...query].some(([key, value]) => key.startsWith('expand') && value === name)
    if (resource === 'subscriptions' && id) {
      const subscription = this.subscriptions.get(id)
      // Stripe no longer knows a cancelled one when it is asked to cancel it.
      if (!subscription || (method === 'DELETE' && subscription.status === 'canceled')) {
        return refusal(404)
      }
      if (method === 'DELETE') this.cancel(subscription)
      return json(subscription)
    }
    if (line === 'GET invoices') {
      return list(
        this.payments
          .map(({ invoice }) => invoice)
          .filter(
            (invoice) =>
              invoice.parent?.subscription_details?.subscription === query.get('subscription') &&
              invoice.status === query.get('status'),
          ),
      )
    }
    if (line === 'GET invoice_payments') {
      const intent = query.get('payment[payment_intent]')
      return list(
        this.payments
          .filter(({ charge, invoice }) =>
            intent ? charge.payment_intent === intent : invoice.id === query.get('invoice'),
          )
          .map(({ charge, invoice }) => ({
            ...fixture<Stripe.InvoicePayment>('invoicePayment'),
            invoice: expands('data.invoice') ? invoice : invoice.id,
            payment: {
              payment_intent: expands('data.payment.payment_intent.latest_charge')
                ? {
                    ...fixture<Stripe.PaymentIntent>('paymentIntent'),
                    id: charge.payment_intent,
                    latest_charge: charge,
                  }
                : charge.payment_intent,
              type: 'payment_intent',
            },
          })),
      )
    }
    if (line === 'GET refunds') {
      return list(this.refunds.filter(({ charge }) => charge === query.get('charge')))
    }
    if (line === 'GET disputes') {
      return list(this.disputes.filter(({ charge }) => charge === query.get('charge')))
    }
    return refusal(404)
  }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json', 'stripe-should-retry': 'false' },
    status,
  })

const list = (data: unknown[]) =>
  json({ data, has_more: false, object: 'list', url: '/v1/made_up' })

const refusal = (status: number) =>
  json({ error: { message: `Nothing for payer@example.com`, type: 'api_error' } }, status)

/** Not `Stripe.Event`, whose hundreds of members a compiler works on for minutes. */
type Envelope = {
  api_version: string
  created: number
  data: { object: object }
  id: string
  type: string
}

let events = 0

/** An event as Stripe sends it, with an id of its own. */
function makeEvent(type: string, object: object, over: Partial<Envelope> = {}) {
  return {
    ...fixture<Envelope>('event'),
    created: Math.floor(Date.now() / 1000),
    data: { object },
    id: `evt_${(events += 1)}`,
    type,
    ...over,
  }
}

const sign = (payload: string, timestamp?: number) =>
  Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET, timestamp })

async function makeServer(billing: BillingConfig = selling) {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  databases.push(db)
  const clock = { now: () => new Date() }
  const mail: string[] = []
  const stripe = new StripeInMemory()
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
    ...(billing.secretKey === '' // Stands for a server with no key.
      ? {}
      : { stripe: createStripeAdapter(KEY, { fetch: stripe.fetch, webhookSecret: SECRET }) }),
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
    const me = async () => {
      const response = await app.request('/v1/me', {
        headers: { authorization: `Bearer ${token}` },
      })
      return (await response.json()) as { pending: boolean }
    }
    return { id, me }
  }

  const post = (body: string, signature: string | null = sign(body)) =>
    app.request(PATH, {
      body,
      headers: {
        'content-type': 'application/json',
        ...(signature === null ? {} : { 'stripe-signature': signature }),
      },
      method: 'POST',
    })
  const send = async (event: object) => (await post(JSON.stringify(event))).status
  const remembered = () =>
    (db.prepare('SELECT id FROM stripe_event ORDER BY id').all() as { id: string }[]).map(
      ({ id }) => id,
    )
  const rows = () => db.prepare('SELECT * FROM subscription ORDER BY id').all()
  return {
    app,
    db,
    entitlements: new Entitlements(db, clock),
    post,
    remembered,
    rows,
    send,
    signIn,
    stripe,
  }
}

type Server = Awaited<ReturnType<typeof makeServer>>

/** A server with an account that has just subscribed, as the first event has told it. */
async function makePaid() {
  const server = await makeServer()
  const account = await server.signIn()
  const subscription = server.stripe.subscribe(account.id)
  const update = () => server.send(makeEvent('customer.subscription.updated', subscription))
  expect(await update()).toBe(200)
  const view = () => server.entitlements.view(account.id)
  expect(view().state).toBe('active')
  logged = []
  server.stripe.asked.length = 0
  return { ...server, account, subscription, update, view }
}

const cancels = ({ stripe }: Pick<Server, 'stripe'>) =>
  stripe.asked.filter((line) => line.startsWith('DELETE'))

let logged: string[]
const errors = () => logged.filter((line) => line.includes('"level":"error"'))

beforeEach(() => {
  // Better Auth, and the check of a signature's time, go by the real one.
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

describe('the webhook', () => {
  it('takes a signed event with no session, logs it as any request, and sends no CORS headers', async () => {
    const { app, post } = await makeServer()
    const response = await post(JSON.stringify(makeEvent('product.created', {})))
    expect(response.status).toBe(200)
    expect(
      [...response.headers.keys()].filter((name) => name.startsWith('access-control')),
    ).toEqual([])
    expect(logged.map((line) => JSON.parse(line) as object)).toEqual([
      { durationMs: expect.any(Number), route: PATH, status: 200 },
    ])
    const preflight = await app.request(PATH, {
      headers: { 'access-control-request-method': 'POST', origin },
      method: 'OPTIONS',
    })
    expect(preflight.status).toBe(404)
    expect(preflight.headers.get('access-control-allow-origin')).toBeNull()
  })

  it.each<[string, (body: string) => [string, string | null]]>([
    ['no signature', (body) => [body, null]],
    ['an empty signature', (body) => [body, '']],
    [
      'a signature of another secret',
      (body) => [
        body,
        Stripe.webhooks.generateTestHeaderString({ payload: body, secret: 'whsec_other' }),
      ],
    ],
    ['an altered body', (body) => [body.replace('active', 'paused'), sign(body)]],
    ['a body with one more space', (body) => [`${body} `, sign(body)]],
    ['a signature from over five minutes ago', (body) => [body, sign(body, START / 1000 - 301)]],
    ['no body', () => ['', sign('')]],
    ['no JSON', () => ['made up', sign('made up')]],
  ])('refuses %s', async (_name, change) => {
    const server = await makeServer()
    const account = await server.signIn()
    const event = makeEvent('customer.subscription.updated', server.stripe.subscribe(account.id))
    const response = await server.post(...change(JSON.stringify(event)))
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'bad_signature' })
    expect(server.stripe.asked).toEqual([])
    expect(server.rows()).toEqual([])
  })

  it('takes a signature of five minutes ago', async () => {
    const { post } = await makeServer()
    const body = JSON.stringify(makeEvent('product.created', {}))
    expect((await post(body, sign(body, START / 1000 - 300))).status).toBe(200)
  })

  it.each([
    ['no key', { ...selling, secretKey: '' }],
    ['no webhook secret', { ...selling, webhookSecret: undefined }],
  ])('answers 503 with %s', async (_name, billing) => {
    const { post } = await makeServer(billing)
    const response = await post(JSON.stringify(makeEvent('product.created', {})))
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'billing_unavailable' })
  })

  it('takes 256 KiB and no more, while other routes keep to 16', async () => {
    const { app, post } = await makeServer()
    const event = JSON.stringify(makeEvent('product.created', {}))
    const padded = (length: number) => event.padEnd(length)
    expect((await post(padded(256 * 1024))).status).toBe(200)
    const response = await post(padded(256 * 1024 + 1))
    expect(response.status).toBe(413)
    expect(await response.json()).toEqual({ error: 'too_large' })
    const other = await app.request('/v1/billing/checkout', {
      body: padded(16 * 1024 + 1),
      method: 'POST',
    })
    expect(other.status).toBe(413)
  })

  it('leaves an event of a type that is not used', async () => {
    const { remembered, send, stripe } = await makeServer()
    expect(await send(makeEvent('customer.updated', fixture('customer')))).toBe(200)
    expect(stripe.asked).toEqual([])
    expect(remembered()).toEqual([])
  })

  it('says so when the events are of another version of the API', async () => {
    const { send, subscription, view } = await makePaid()
    subscription.cancel_at = seconds(31)
    const event = makeEvent('customer.subscription.updated', subscription, {
      api_version: '2024-06-20',
    })
    expect(await send(event)).toBe(200)
    expect(errors().join()).toContain('another API version')
    expect(view().cancelsAt).toBe(iso(31))
  })
})

describe('what an event does', () => {
  it('makes the account paid at a finished Checkout, and lets a waiting device in', async () => {
    const server = await makeServer()
    const account = await server.signIn()
    await server.signIn()
    await server.signIn()
    const waiting = await server.signIn()
    expect((await waiting.me()).pending).toBe(true)
    server.stripe.subscribe(account.id, 'sub_made_up')
    expect(
      await server.send(makeEvent('checkout.session.completed', fixture('checkoutSession'))),
    ).toBe(200)
    expect(server.entitlements.view(account.id)).toEqual({
      cancelsAt: null,
      endedAt: null,
      periodEnd: iso(31),
      plan: 'monthly',
      state: 'active',
      v: 1,
    })
    expect(server.rows()).toMatchObject([{ customer_id: 'cus_made_up', id: 'sub_made_up' }])
    expect((await waiting.me()).pending).toBe(false)
  })

  it.each([
    'customer.subscription.created',
    'customer.subscription.updated',
    'customer.subscription.deleted',
    'invoice.paid',
    'invoice.payment_failed',
    'charge.refunded',
    'charge.dispute.closed',
  ])('finds the subscription of %s', async (type) => {
    const server = await makeServer()
    const account = await server.signIn()
    const subscription = server.stripe.subscribe(account.id)
    const [payment] = server.stripe.payments
    const object = type.startsWith('customer')
      ? subscription
      : type.startsWith('invoice')
        ? payment!.invoice
        : type === 'charge.refunded'
          ? payment!.charge
          : server.stripe.dispute(payment!, 'won')
    const event = makeEvent(type, object)
    expect(await server.send(event)).toBe(200)
    expect(server.entitlements.view(account.id).state).toBe('active')
    expect(server.remembered()).toEqual([event.id])
  })

  it('sees to the subscriptions of a customer that was deleted', async () => {
    const { send, stripe, subscription, view } = await makePaid()
    stripe.cancel(subscription, seconds(3))
    expect(await send(makeEvent('customer.deleted', fixture('customer')))).toBe(200)
    expect(view()).toMatchObject({ endedAt: iso(3), state: 'ended' })
    expect(await send(makeEvent('customer.deleted', { id: 'cus_other' }))).toBe(200)
  })

  it('moves the end of the period at a renewal', async () => {
    const { send, stripe, subscription, view } = await makePaid()
    subscription.items.data[0]!.current_period_end = seconds(59)
    const { invoice } = stripe.pay('sub_1', 31, 59)
    expect(await send(makeEvent('invoice.paid', invoice))).toBe(200)
    expect(view()).toMatchObject({ periodEnd: iso(59), state: 'active' })
  })

  it.each([
    ['active', 'active'],
    ['trialing', 'active'],
    ['past_due', 'past_due'],
    ['canceled', 'ended'],
    ['unpaid', 'ended'],
    ['incomplete_expired', 'ended'],
    ['paused', 'ended'],
    ['incomplete', 'none'],
  ] as const)('takes %s for %s', async (status, state) => {
    const { entitlements, send, signIn, stripe } = await makeServer()
    const account = await signIn()
    const subscription = stripe.subscribe(account.id)
    subscription.status = status
    vi.setSystemTime(day(5))
    const event = makeEvent('customer.subscription.updated', subscription, { created: seconds(4) })
    expect(await send(event)).toBe(200)
    const view = entitlements.view(account.id)
    expect(view.state).toBe(state)
    // Stripe gave no date, so it is the event's.
    expect(view.endedAt).toBe(state === 'ended' ? iso(4) : null)
  })

  it('keeps an account paid through a failed payment, and ends it when the retries do', async () => {
    const { account, entitlements, send, stripe, subscription, view } = await makePaid()
    subscription.status = 'past_due'
    const { charge, invoice } = stripe.pay('sub_1', 31, 59)
    Object.assign(invoice, { status: 'open' })
    Object.assign(charge, { paid: false, status: 'failed' })
    expect(await send(makeEvent('invoice.payment_failed', invoice))).toBe(200)
    expect(view().state).toBe('past_due')
    expect(entitlements.capabilities(account.id).paid).toBe(true)

    stripe.cancel(subscription, seconds(45))
    vi.setSystemTime(day(46))
    expect(await send(makeEvent('customer.subscription.deleted', subscription))).toBe(200)
    expect(view()).toMatchObject({ endedAt: iso(45), state: 'ended' })
  })

  it('does not move the date of a Lapse that has begun', async () => {
    const { account, entitlements, stripe, subscription, update, view } = await makePaid()
    subscription.status = 'unpaid'
    vi.setSystemTime(day(40))
    await update()
    const rev = entitlements.rev(account.id)
    vi.setSystemTime(day(50))
    await update()
    expect(entitlements.rev(account.id)).toBe(rev)
    stripe.cancel(subscription)
    await update()
    expect(view().endedAt).toBe(iso(40))
    // Paid after all, and ended again: another Lapse.
    subscription.status = 'active'
    await update()
    subscription.status = 'unpaid'
    subscription.ended_at = null
    await update()
    expect(view().endedAt).toBe(iso(50))
  })

  it.each([
    ['at the end of the period', { cancel_at_period_end: true }, iso(31)],
    ['on a date', { cancel_at: seconds(20) }, iso(20)],
    ['not at all', {}, null],
  ])('stays paid when it cancels %s', async (_name, change, cancelsAt) => {
    const { subscription, update, view } = await makePaid()
    Object.assign(subscription, change)
    expect(await update()).toBe(200)
    expect(view()).toMatchObject({ cancelsAt, endedAt: null, state: 'active' })
  })

  it('reads the plan from the price, and guesses none', async () => {
    const { remembered, send, subscription, update, view } = await makePaid()
    const [item] = subscription.items.data
    item!.price.id = 'price_made_up_yearly'
    expect(await update()).toBe(200)
    expect(view().plan).toBe('yearly')
    const known = remembered()
    item!.price.id = 'price_other'
    const event = makeEvent('customer.subscription.updated', subscription)
    expect(await send(event)).toBe(500)
    expect(errors().join()).toContain('UNKNOWN_PRICE')
    expect(view().plan).toBe('yearly')
    expect(remembered()).toEqual(known)
    item!.price.id = 'price_made_up_monthly'
    expect(await send(event)).toBe(200)
    expect(view().plan).toBe('monthly')
  })

  it('fails for a status it does not know', async () => {
    const { subscription, update, view } = await makePaid()
    subscription.status = 'made_up'
    expect(await update()).toBe(500)
    expect(errors().join()).toContain('UNKNOWN_STATUS')
    expect(view().state).toBe('active')
  })

  it('gives Lander Plus again to one who buys after a Lapse', async () => {
    const { account, send, stripe, subscription, update, view } = await makePaid()
    stripe.cancel(subscription)
    await update()
    expect(view().state).toBe('ended')
    const next = stripe.subscribe(account.id, 'sub_2')
    expect(await send(makeEvent('customer.subscription.created', next))).toBe(200)
    expect(view().state).toBe('active')
    // The one that ended is no second one to pay for.
    expect(errors()).toEqual([])
  })
})

describe('a refund and a dispute', () => {
  it('ends the plan at a full refund, and has Stripe cancel it', async () => {
    const { remembered, rows, send, stripe, subscription, update, view } = await makePaid()
    const [payment] = stripe.payments
    vi.setSystemTime(day(3))
    stripe.refund(payment!, 100, 1)
    stripe.refund(payment!, 200, 2)
    const event = makeEvent('charge.refunded', payment!.charge)
    expect(await send(event)).toBe(200)
    expect(view()).toMatchObject({ endedAt: iso(2), state: 'ended' })
    expect(rows()).toMatchObject([{ ended_at: iso(3), refunded_at: iso(2), status: 'ended' }])
    expect(cancels({ stripe })).toEqual(['DELETE subscriptions/sub_1'])
    expect(remembered()).toContain(event.id)

    // Even were it active again.
    Object.assign(subscription, { ended_at: null, status: 'active' })
    payment!.charge.amount_refunded = 0
    expect(await update()).toBe(200)
    expect(view().state).toBe('ended')
  })

  it('changes nothing at a partial refund', async () => {
    const { account, entitlements, send, stripe, view } = await makePaid()
    const rev = entitlements.rev(account.id)
    const [payment] = stripe.payments
    stripe.refund(payment!, 299, 1)
    expect(await send(makeEvent('charge.refunded', payment!.charge))).toBe(200)
    expect(view().state).toBe('active')
    expect(entitlements.rev(account.id)).toBe(rev)
    expect(cancels({ stripe })).toEqual([])
  })

  it('changes nothing when what is refunded is a period before the one paid for', async () => {
    const { rows, send, stripe, view } = await makePaid()
    const [old] = stripe.payments
    const renewal = stripe.pay('sub_1', 31, 59)
    stripe.refund(old!, 300, 32)
    expect(await send(makeEvent('charge.refunded', old!.charge))).toBe(200)
    expect(view().state).toBe('active')
    expect(rows()).toMatchObject([{ refunded_at: null }])
    expect(cancels({ stripe })).toEqual([])

    stripe.refund(renewal, 300, 33)
    expect(await send(makeEvent('charge.refunded', renewal.charge))).toBe(200)
    expect(view()).toMatchObject({ endedAt: iso(0), state: 'ended' })
  })

  it('goes by the period that was paid when the renewal was not', async () => {
    const { send, stripe, subscription, view } = await makePaid()
    const [paid] = stripe.payments
    subscription.status = 'past_due'
    Object.assign(stripe.pay('sub_1', 31, 59).invoice, { status: 'open' })
    stripe.refund(paid!, 300, 33)
    expect(await send(makeEvent('charge.refunded', paid!.charge))).toBe(200)
    expect(view().state).toBe('ended')
  })

  it('does not take the credit for a yearly plan that was left for the period paid for', async () => {
    const { send, stripe, view } = await makePaid()
    const [monthly] = stripe.payments
    // Paid the same day as the switch, for what was left of the other plan.
    const credit = stripe.pay('sub_1', 5, 365, true)
    stripe.refund(credit, 300, 6)
    expect(await send(makeEvent('charge.refunded', credit.charge))).toBe(200)
    expect(view().state).toBe('active')
    stripe.refund(monthly!, 300, 6)
    expect(await send(makeEvent('charge.refunded', monthly!.charge))).toBe(200)
    expect(view().state).toBe('ended')
  })

  it.each([
    ['lost', 'ended'],
    ['won', 'active'],
    ['under_review', 'active'],
    ['needs_response', 'active'],
    ['warning_closed', 'active'],
    ['prevented', 'active'],
  ])('with a dispute that is %s, is %s', async (status, state) => {
    const { rows, send, stripe, view } = await makePaid()
    const dispute = stripe.dispute(stripe.payments[0]!, status)
    vi.setSystemTime(day(9))
    expect(await send(makeEvent('charge.dispute.closed', dispute))).toBe(200)
    expect(view().state).toBe(state)
    expect(rows()).toMatchObject([{ refunded_at: state === 'ended' ? iso(9) : null }])
    expect(cancels({ stripe })).toHaveLength(state === 'ended' ? 1 : 0)
  })

  it('fails when Stripe does not cancel, and finishes the next time', async () => {
    const { remembered, rows, send, stripe, subscription, view } = await makePaid()
    const known = remembered()
    const [payment] = stripe.payments
    stripe.refund(payment!, 300, 0)
    const event = makeEvent('charge.refunded', payment!.charge)
    stripe.hook = (line) => {
      if (!line.startsWith('DELETE')) return
      // What the request did before it was answered is taken back.
      Object.assign(subscription, { canceled_at: null, ended_at: null, status: 'active' })
      return refusal(500)
    }
    expect(await send(event)).toBe(500)
    expect(view().state).toBe('ended')
    expect(remembered()).toEqual(known)

    stripe.hook = () => undefined
    expect(await send(event)).toBe(200)
    expect(subscription.status).toBe('canceled')
    expect(rows()).toMatchObject([{ refunded_at: iso(0), status: 'ended' }])
    expect(remembered()).toContain(event.id)
  })

  it('takes one that was cancelled meanwhile for cancelled', async () => {
    const { send, stripe, subscription, view } = await makePaid()
    const [payment] = stripe.payments
    stripe.refund(payment!, 300, 0)
    stripe.hook = (line) => (line.startsWith('DELETE') ? refusal(404) : undefined)
    const cancelledAlready = makeEvent('charge.refunded', payment!.charge)
    expect(await send(cancelledAlready)).toBe(200)
    expect(subscription.status).toBe('canceled')
    expect(view().state).toBe('ended')
  })

  it('cancels one that renewed after its refund, and says that it was paid for', async () => {
    const { send, stripe, subscription } = await makePaid()
    const [payment] = stripe.payments
    stripe.refund(payment!, 300, 0)
    stripe.hook = (line) => {
      if (!line.startsWith('DELETE')) return
      Object.assign(subscription, { canceled_at: null, ended_at: null, status: 'active' })
      return refusal(500)
    }
    expect(await send(makeEvent('charge.refunded', payment!.charge))).toBe(500)
    stripe.hook = () => undefined
    const { invoice } = stripe.pay('sub_1', 31, 59)
    logged = []
    expect(await send(makeEvent('invoice.paid', invoice))).toBe(200)
    expect(subscription.status).toBe('canceled')
    expect(errors().join()).toContain('sub_1')
  })
})

describe('events that come twice, late or together', () => {
  it('does nothing the second time, and forgets an id after 30 days', async () => {
    const { remembered, send, stripe, subscription } = await makePaid()
    const [first] = remembered()
    const event = makeEvent('customer.subscription.updated', subscription)
    expect(await send(event)).toBe(200)
    stripe.asked.length = 0
    expect(await send(event)).toBe(200)
    expect(stripe.asked).toEqual([])
    vi.setSystemTime(day(30))
    const later = makeEvent('customer.subscription.updated', subscription)
    expect(await send(later)).toBe(200)
    expect(remembered()).toContain(first)
    vi.setSystemTime(day(30).getTime() + 1)
    const last = makeEvent('customer.subscription.updated', subscription)
    expect(await send(last)).toBe(200)
    expect(remembered().sort()).toEqual([later.id, last.id].sort())
  })

  it('asks Stripe nothing for a payment it has seen to, and once for two of an event at once', async () => {
    const { send, stripe } = await makePaid()
    const event = makeEvent('charge.refunded', stripe.payments[0]!.charge)
    expect(await Promise.all([send(event), send(event)])).toEqual([200, 200])
    expect(stripe.asked.filter((line) => line.startsWith('GET subscriptions'))).toHaveLength(1)
    stripe.asked.length = 0
    expect(await send(event)).toBe(200)
    expect(stripe.asked).toEqual([])
  })

  it('goes by what Stripe says now, whatever an old event holds', async () => {
    const { send, stripe, subscription, view } = await makePaid()
    const old = makeEvent('customer.subscription.updated', structuredClone(subscription))
    vi.setSystemTime(day(2))
    stripe.cancel(subscription)
    expect(await send(makeEvent('customer.subscription.deleted', subscription))).toBe(200)
    expect(await send(old)).toBe(200)
    expect(view()).toMatchObject({ endedAt: iso(2), state: 'ended' })
  })

  it('sees to one event of a subscription at a time', async () => {
    const { send, stripe, subscription, view } = await makePaid()
    let answer = () => undefined as void
    const late = new Promise<void>((resolve) => {
      answer = resolve
    })
    // The first answer was true when Stripe gave it, and is slow on its way.
    let held = false
    stripe.hook = async (line) => {
      if (held || !line.startsWith('GET subscriptions')) return
      held = true
      await late
    }
    const first = send(makeEvent('customer.subscription.updated', subscription))
    await vi.waitFor(() => expect(held).toBe(true))
    stripe.cancel(subscription)
    const second = send(makeEvent('customer.subscription.deleted', subscription))
    await new Promise((resolve) => setTimeout(resolve, 20))
    answer()
    expect(await Promise.all([first, second])).toEqual([200, 200])
    expect(view().state).toBe('ended')
  })

  it('leaves nothing half done when Stripe or the database fails', async () => {
    const { db, remembered, rows, send, stripe, subscription, view } = await makePaid()
    const before = { ids: remembered(), rows: rows() }
    subscription.status = 'past_due'
    const event = makeEvent('customer.subscription.updated', subscription)
    for (const path of ['subscriptions', 'invoices', 'invoice_payments']) {
      stripe.hook = (line) => (line.startsWith(`GET ${path}`) ? refusal(500) : undefined)
      expect(await send(event)).toBe(500)
      expect({ ids: remembered(), rows: rows() }).toEqual(before)
    }
    expect(errors()).toHaveLength(3)
    expect(errors()[0]).toContain('StripeFailure HTTP_500')
    expect(errors()[0]).toContain(event.id)

    stripe.hook = () => undefined
    db.exec(`CREATE TRIGGER refuse BEFORE INSERT ON stripe_event
      BEGIN SELECT RAISE(ABORT, 'made up'); END`)
    expect(await send(event)).toBe(500)
    expect({ ids: remembered(), rows: rows() }).toEqual(before)
    db.exec('DROP TRIGGER refuse')
    expect(await send(event)).toBe(200)
    expect(view().state).toBe('past_due')
  })
})

describe('whose subscription it is', () => {
  it('logs both when an account pays for two, and cancels neither', async () => {
    const { account, send, stripe } = await makePaid()
    const second = stripe.subscribe(account.id, 'sub_2')
    expect(await send(makeEvent('customer.subscription.created', second))).toBe(200)
    expect(errors()).toHaveLength(1)
    expect(errors()[0]).toContain('"subscriptions":["sub_1","sub_2"]')
    expect(cancels({ stripe })).toEqual([])
  })

  it('does not count one that was refunded and is still to be cancelled', async () => {
    const { account, send, stripe, subscription } = await makePaid()
    stripe.refund(stripe.payments[0]!, 300, 0)
    stripe.hook = (line) => {
      if (!line.startsWith('DELETE')) return
      Object.assign(subscription, { canceled_at: null, ended_at: null, status: 'active' })
      return refusal(500)
    }
    expect(await send(makeEvent('customer.subscription.updated', subscription))).toBe(500)
    logged = []
    const second = stripe.subscribe(account.id, 'sub_2')
    expect(await send(makeEvent('customer.subscription.created', second))).toBe(200)
    expect(errors()).toEqual([])
  })

  it('leaves a subscription with no account of ours', async () => {
    const { remembered, rows, send, stripe } = await makeServer()
    const event = makeEvent('customer.subscription.updated', stripe.subscribe(null))
    expect(await send(event)).toBe(200)
    expect(rows()).toEqual([])
    expect(remembered()).toEqual([])
    const lines = logged.filter((line) => line.includes(event.id))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('customer.subscription.updated')
  })

  it.each([
    ['checkout.session.completed', { ...fixture<object>('checkoutSession'), subscription: null }],
    ['invoice.paid', { ...fixture<object>('invoice'), parent: null }],
    ['charge.refunded', { ...fixture<object>('charge'), payment_intent: null }],
    ['charge.refunded', fixture<object>('charge')],
    ['charge.dispute.closed', fixture<object>('dispute')],
  ])('leaves %s of no subscription', async (type, object) => {
    const { remembered, send } = await makeServer()
    const event = makeEvent(type, object)
    expect(await send(event)).toBe(200)
    expect(remembered()).toEqual([])
    expect(logged.filter((line) => line.includes(event.id))).toHaveLength(1)
    expect(errors()).toEqual([])
  })

  it('cancels what an account that was deleted would go on paying for', async () => {
    const { account, db, rows, send, stripe, subscription, update } = await makePaid()
    deleteAccount(db, account.id, new Date())
    // Whatever the plan, as nothing is recorded.
    subscription.items.data[0]!.price.id = 'price_other'
    const event = makeEvent('customer.subscription.updated', subscription)
    stripe.hook = (line) => {
      if (!line.startsWith('DELETE')) return
      Object.assign(subscription, { canceled_at: null, ended_at: null, status: 'active' })
      return refusal(500)
    }
    expect(await send(event)).toBe(500)
    stripe.hook = () => undefined
    logged = []
    expect(await send(event)).toBe(200)
    expect(subscription.status).toBe('canceled')
    expect(errors()).toHaveLength(1)
    expect(errors()[0]).toContain('sub_1')
    expect(rows()).toEqual([])

    stripe.asked.length = 0
    logged = []
    expect(await update()).toBe(200)
    expect(cancels({ stripe })).toEqual([])
    expect(errors()).toEqual([])
  })

  it('only says so of an account it has never heard of', async () => {
    const { rows, send, stripe } = await makeServer()
    const event = makeEvent('customer.subscription.updated', stripe.subscribe('made-up-account'))
    expect(await send(event)).toBe(200)
    expect(cancels({ stripe })).toEqual([])
    expect(rows()).toEqual([])
    expect(errors()).toHaveLength(1)
    expect(errors()[0]).toContain('sub_1')
  })

  it('never moves a subscription to another account', async () => {
    const { rows, send, signIn, subscription } = await makePaid()
    const before = rows()
    const other = await signIn('other@example.com')
    subscription.metadata = { accountId: other.id }
    expect(await send(makeEvent('customer.subscription.updated', subscription))).toBe(200)
    expect(rows()).toEqual(before)
    expect(errors()).toHaveLength(1)
    expect(errors()[0]).toContain('another account')
  })
})

it('logs nothing private', async () => {
  const { account, db, post, send, stripe, subscription } = await makePaid()
  const [payment] = stripe.payments
  stripe.subscribe(account.id, 'sub_2')
  await send(makeEvent('customer.subscription.created', stripe.subscriptions.get('sub_2')!))
  await send(makeEvent('invoice.paid', { ...payment!.invoice, parent: null }))
  await send(
    makeEvent('checkout.session.completed', {
      ...fixture<object>('checkoutSession'),
      subscription: 'sub_missing',
    }),
  )
  const body = JSON.stringify(makeEvent('charge.refunded', payment!.charge))
  await post(body, sign('another body'))
  stripe.refund(payment!, 300, 0)
  await post(body)
  deleteAccount(db, account.id, new Date())
  subscription.status = 'active'
  await send(makeEvent('charge.refunded', payment!.charge))
  expect(errors().length).toBeGreaterThan(2)
  const log = logged.join('\n')
  for (const secret of [
    '@',
    'Payer',
    '300',
    'v1=',
    SECRET,
    KEY,
    'Nothing for',
    'amount',
    account.id,
  ]) {
    expect(log).not.toContain(secret)
  }
})
