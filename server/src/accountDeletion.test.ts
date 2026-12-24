import { DatabaseSync } from 'node:sqlite'
import Stripe from 'stripe'
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest'

import { createApp } from './app.js'
import { fakePrices, fakeWebhookSecret } from './config.js'
import { Entitlements, type SubscriptionChange } from './entitlements.js'
import { FakeStripeGateway, STRIPE_API_VERSION, StripeFailure } from './stripeGateway.js'
import { Subscriptions } from './subscriptions.js'
import { Sweeps } from './sweeps.js'

const EMAIL = 'person@example.com'
const origin = 'chrome-extension://ocglhjclnhfbgbccffinhioaangigioa'
const clock = { now: () => new Date() }
const databases: DatabaseSync[] = []
/** Better Auth counts sign-ins by address, over every test. */
let addresses = 0
let events = 0
let logged: string[]
const errors = () => logged.filter((line) => line.includes('"level":"error"'))

/** Something that waits until it is let go. */
function makeGate() {
  let open = () => undefined as void
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { open, opened }
}

const untilCalled = (mock: Mock) => vi.waitFor(() => expect(mock).toHaveBeenCalled())
/** Until a deletion, or an event, has asked for its turn. */
const untilAsked = (method: 'cancel' | 'update') =>
  untilCalled(vi.mocked(Subscriptions.prototype[method]))

async function makeServer({ isConfigured = true } = {}) {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  databases.push(db)
  const mail: string[] = []
  const published: string[] = []
  const stripe = new FakeStripeGateway()
  const sweeps = new Sweeps(clock)
  const app = await createApp({
    clock,
    config: {
      authSecret: 'a'.repeat(32),
      ...(isConfigured
        ? {
            billing: {
              checkoutTaxMode: 'managed_payments' as const,
              fakeStripe: true,
              prices: fakePrices,
              sellingEnabled: true,
              stripeMode: 'test' as const,
              webhookSecret: fakeWebhookSecret,
            },
          }
        : {}),
      databasePath: ':memory:',
      nodeEnv: 'test',
      port: 3000,
      serverUrl: 'https://lander.example.com',
      trustAnyExtensionOrigin: false,
      trustedExtensionIds: ['ocglhjclnhfbgbccffinhioaangigioa'],
      trustProxyHeader: 'x-test-client-ip',
    },
    db,
    getClientAddress: () => undefined,
    mailer: {
      send: async ({ text }) => {
        mail.push(text)
      },
    },
    objectStore: {
      delete: async () => undefined,
      get: async () => undefined,
      list: async () => [],
      put: async (_key, value) => {
        published.push(new TextDecoder().decode(value))
      },
    },
    ...(isConfigured ? { stripe } : {}),
    sweeps,
  })

  const signIn = async () => {
    const clientIp = `192.0.2.${(addresses += 1)}`
    const post = (path: string, body: object) =>
      app.request(`/api/auth/${path}`, {
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', origin, 'x-test-client-ip': clientIp },
        method: 'POST',
      })
    await post('email-otp/send-verification-otp', { email: EMAIL, type: 'sign-in' })
    const otp = mail.at(-1)?.match(/\b\d{6}\b/)?.[0]
    const response = await post('sign-in/email-otp', { email: EMAIL, otp })
    const headers = { authorization: `Bearer ${response.headers.get('set-auth-token')}` }
    const me = () => app.request('/v1/me', { headers })
    // The first request makes the last of the account's rows.
    expect((await me()).status).toBe(200)
    return { me, remove: () => app.request('/v1/account', { headers, method: 'DELETE' }) }
  }

  const device = await signIn()
  const { id } = db.prepare('SELECT id FROM user').get() as { id: string }
  const entitlements = new Entitlements(db, clock)

  /** One at Stripe and, unless it `isNew`, on record too. */
  const subscribe = (
    subscriptionId: string,
    {
      closed = false,
      isNew = false,
      ...over
    }: Partial<SubscriptionChange> & { closed?: boolean; isNew?: boolean } = {},
  ) => {
    const change: SubscriptionChange = {
      accountId: id,
      cancelsAt: null,
      customerId: 'cus_1',
      endedAt: null,
      periodEnd: new Date('2027-02-01'),
      plan: 'monthly',
      refundedAt: null,
      status: 'active',
      subscriptionId,
      ...over,
    }
    stripe.subscriptions.set(subscriptionId, {
      accountId: id,
      cancelsAt: null,
      closed,
      customerId: change.customerId,
      endedAt: change.endedAt,
      id: subscriptionId,
      periodEnd: new Date('2027-02-01'),
      priceId: fakePrices.monthly,
      refund: null,
      status: change.status,
    })
    if (!isNew) entitlements.record(change, { closed, version: 0 })
  }

  const send = async (subscriptionId: string) => {
    const payload = JSON.stringify({
      api_version: STRIPE_API_VERSION,
      data: { object: { id: subscriptionId, object: 'subscription' } },
      id: `evt_${(events += 1)}`,
      object: 'event',
      type: 'customer.subscription.updated',
    })
    const signature = Stripe.webhooks.generateTestHeaderString({
      payload,
      secret: fakeWebhookSecret,
    })
    const response = await app.request('/v1/stripe/webhook', {
      body: payload,
      headers: { 'stripe-signature': signature },
      method: 'POST',
    })
    return response.status
  }

  /** Every row there is, but for the events that were handled. */
  const rows = () => {
    const tables = db
      .prepare(
        `SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
         AND name NOT IN ('server_migrations', 'stripe_event')`,
      )
      .all() as { name: string }[]
    return Object.fromEntries(
      tables
        .map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}"`).all()] as const)
        .filter(([, found]) => found.length > 0),
    )
  }
  /** That nothing is left but the record of the deletion. */
  const expectDeleted = () => {
    expect(rows()).toEqual({ deleted_account: [{ deleted_at: expect.any(String), user_id: id }] })
    expect(published.at(-1)).toContain(id)
  }

  const cancel = vi.spyOn(stripe, 'cancelSubscription')
  return {
    ...device,
    cancel,
    cancelled: () => cancel.mock.calls.map(([subscriptionId]) => subscriptionId),
    entitlements,
    expectDeleted,
    id,
    published,
    rows,
    send,
    signIn,
    stripe,
    subscribe,
    sweeps,
  }
}

beforeEach(() => {
  vi.useFakeTimers({
    now: new Date('2027-01-01'),
    toFake: ['Date', 'setTimeout', 'clearTimeout'],
  })
  vi.spyOn(Subscriptions.prototype, 'cancel')
  vi.spyOn(Subscriptions.prototype, 'update')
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

describe('deleting an account', () => {
  it('has Stripe cancel its subscriptions, both of them, before any row goes', async () => {
    const { cancel, cancelled, expectDeleted, remove, rows, stripe, subscribe } = await makeServer()
    subscribe('sub_1')
    subscribe('sub_2')
    const before = rows()
    const during: object[] = []
    cancel.mockImplementation(async (id) => {
      during.push(rows())
      stripe.subscriptions.set(id, { ...stripe.subscriptions.get(id)!, closed: true })
      await Promise.resolve()
      during.push(rows())
    })
    expect((await remove()).status).toBe(204)
    expect(cancelled()).toEqual(['sub_1', 'sub_2'])
    expect(during).toEqual([before, before, before, before])
    expectDeleted()
    expect(errors()).toEqual([])
  })

  it('leaves everything when one cannot be cancelled, and finishes the next time', async () => {
    const server = await makeServer()
    const { cancel, entitlements, expectDeleted, id, me, published, remove, rows, subscribe } =
      server
    subscribe('sub_1')
    subscribe('sub_2')
    const before = rows()
    cancel.mockResolvedValueOnce().mockRejectedValueOnce(new StripeFailure(500))
    const response = await remove()
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'billing_unavailable' })
    expect(rows()).toEqual(before)
    expect(published).toEqual([])
    expect(entitlements.capabilities(id).paid).toBe(true)
    expect((await me()).status).toBe(200)
    expect(errors()).toHaveLength(1)
    expect(errors()[0]).toContain('"subscription":"sub_2"')
    expect(errors()[0]).toContain('StripeFailure HTTP_500')
    expect(logged.join()).not.toContain(id)
    expect(logged.join()).not.toContain('@')

    expect((await remove()).status).toBe(204)
    expectDeleted()
  })

  type Server = Awaited<ReturnType<typeof makeServer>>

  it.each<[string, (server: Server) => void]>([
    [
      'whose subscription ended and is closed',
      ({ subscribe }) => subscribe('sub_1', { closed: true, endedAt: new Date(), status: 'ended' }),
    ],
    [
      'with a complimentary plan',
      ({ entitlements, id }) => void entitlements.grantComplimentary(id),
    ],
    ['that is free', () => undefined],
  ])('asks Stripe nothing for one %s, and does not need it', async (_name, prepare) => {
    for (const isConfigured of [true, false]) {
      const server = await makeServer({ isConfigured })
      prepare(server)
      const asked = [
        server.cancel,
        vi.spyOn(server.stripe, 'getSubscription'),
        vi.spyOn(server.stripe, 'listSubscriptions'),
      ]
      expect((await server.remove()).status).toBe(204)
      server.expectDeleted()
      for (const ask of asked) expect(ask).not.toHaveBeenCalled()
    }
  })

  it.each<[string, Partial<SubscriptionChange>]>([
    ['unpaid', { endedAt: new Date('2027-01-01'), status: 'ended' }],
    ['past due', { status: 'past_due' }],
    ['not paid yet', { status: 'incomplete' }],
    ['refunded', { refundedAt: new Date('2027-01-01') }],
  ])('cancels one that is %s and still open', async (_name, over) => {
    const { expectDeleted, remove, stripe, subscribe } = await makeServer()
    subscribe('sub_1', over)
    expect((await remove()).status).toBe(204)
    expect(stripe.subscriptions.get('sub_1')?.closed).toBe(true)
    expectDeleted()
  })

  it('refuses when there is one to cancel and Stripe is not configured', async () => {
    const { published, remove, rows, subscribe } = await makeServer({ isConfigured: false })
    subscribe('sub_1')
    const before = rows()
    const response = await remove()
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'billing_unavailable' })
    expect(rows()).toEqual(before)
    expect(published).toEqual([])
    expect(errors()).toHaveLength(1)
    expect(errors()[0]).toContain('sub_1')
  })

  it('is still not for a device that waits for a place', async () => {
    const { cancel, rows, signIn, subscribe } = await makeServer()
    subscribe('sub_1', { status: 'incomplete' })
    await signIn()
    await signIn()
    const waiting = await signIn()
    const before = rows()
    expect((await waiting.remove()).status).toBe(403)
    expect(cancel).not.toHaveBeenCalled()
    expect(rows()).toEqual(before)
  })

  it('may be asked for twice at once', async () => {
    const { cancel, expectDeleted, remove, subscribe } = await makeServer()
    subscribe('sub_1')
    const gate = makeGate()
    cancel.mockImplementationOnce(() => gate.opened)
    const both = Promise.all([remove(), remove()])
    await vi.waitFor(() => expect(Subscriptions.prototype.cancel).toHaveBeenCalledTimes(2))
    gate.open()
    const responses = await both
    expect(responses.map(({ status }) => status)).toEqual([204, 204])
    expectDeleted()
  })
})

describe('what comes in the middle of a deletion', () => {
  it('waits for its turn when it is about a subscription being cancelled', async () => {
    const { cancel, cancelled, expectDeleted, remove, send, stripe, subscribe } = await makeServer()
    subscribe('sub_1')
    subscribe('sub_2')
    const asked = vi.spyOn(stripe, 'getSubscription')
    const gate = makeGate()
    cancel.mockImplementation(async (id) => {
      if (id === 'sub_1') await gate.opened
      stripe.subscriptions.set(id, {
        ...stripe.subscriptions.get(id)!,
        closed: true,
        endedAt: new Date(),
        status: 'ended',
      })
    })
    const deletion = remove()
    await untilCalled(cancel)
    const event = send('sub_1')
    await untilAsked('update')
    expect(asked).not.toHaveBeenCalled()
    gate.open()
    expect((await deletion).status).toBe(204)
    expect(await event).toBe(200)
    expect(cancelled()).toEqual(['sub_1', 'sub_2'])
    expectDeleted()
    expect(errors()).toEqual([])
  })

  it.each(['an event', 'a sweep'])('is waited for when it is %s under way', async (kind) => {
    const { cancel, expectDeleted, remove, send, stripe, subscribe, sweeps } = await makeServer()
    subscribe('sub_1')
    const gate = makeGate()
    const asked = vi.spyOn(stripe, 'getSubscription').mockImplementationOnce(async (id) => {
      const answer = stripe.subscriptions.get(id)!
      await gate.opened
      return answer
    })
    const work = kind === 'an event' ? send('sub_1') : sweeps.run()
    // For the pause before the first subscription of a sweep.
    await vi.advanceTimersByTimeAsync(1000)
    await untilCalled(asked)
    const deletion = remove()
    await untilAsked('cancel')
    expect(cancel).not.toHaveBeenCalled()
    gate.open()
    expect((await deletion).status).toBe(204)
    // For the pause before the list of new ones, which a sweep asks for last.
    await vi.advanceTimersByTimeAsync(5000)
    await work
    expect(cancel).toHaveBeenCalledOnce()
    expectDeleted()
    expect(errors()).toEqual([])
  })

  it('has a subscription that is recorded meanwhile cancelled too', async () => {
    const { cancel, cancelled, expectDeleted, remove, send, stripe, subscribe } = await makeServer()
    subscribe('sub_1')
    subscribe('sub_2', { isNew: true })
    cancel.mockImplementationOnce(async () => {
      expect(await send('sub_2')).toBe(200)
    })
    expect((await remove()).status).toBe(204)
    expect(cancelled()).toEqual(['sub_1', 'sub_2'])
    expect(stripe.subscriptions.get('sub_2')?.closed).toBe(true)
    expectDeleted()
  })

  it('brings nothing back when the account goes while Stripe is asked', async () => {
    const { expectDeleted, remove, send, stripe, subscribe } = await makeServer()
    // Not on record, so the deletion does not know to wait for it.
    subscribe('sub_1', { isNew: true })
    const gate = makeGate()
    const asked = vi.spyOn(stripe, 'getSubscription').mockImplementationOnce(async (id) => {
      const answer = stripe.subscriptions.get(id)!
      await gate.opened
      return answer
    })
    const event = send('sub_1')
    await untilCalled(asked)
    expect((await remove()).status).toBe(204)
    gate.open()
    expect(await event).toBe(200)
    expect(stripe.subscriptions.get('sub_1')?.closed).toBe(true)
    expectDeleted()
  })
})

it('brings nothing back with an event after the deletion', async () => {
  const { cancel, expectDeleted, remove, send, subscribe } = await makeServer()
  subscribe('sub_1')
  expect((await remove()).status).toBe(204)
  expect(await send('sub_1')).toBe(200)
  expect(cancel).toHaveBeenCalledOnce()
  expectDeleted()
  expect(errors()).toEqual([])
})
