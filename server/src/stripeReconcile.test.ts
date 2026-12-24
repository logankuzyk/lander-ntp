import { DatabaseSync } from 'node:sqlite'
import Stripe from 'stripe'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { deleteAccount } from './accounts.js'
import { createApp } from './app.js'
import { fakePrices, fakeWebhookSecret } from './config.js'
import { Devices } from './devices.js'
import { Entitlements } from './entitlements.js'
import {
  FakeStripeGateway,
  STRIPE_API_VERSION,
  StripeFailure,
  type SubscriptionSnapshot,
} from './stripeGateway.js'
import { StripeReconciler } from './stripeReconcile.js'
import { Subscriptions } from './subscriptions.js'
import { Sweeps } from './sweeps.js'

const DAY = 24 * 60 * 60 * 1000
const START = Date.UTC(2027, 0, 1)
const EMAIL = 'person@example.com'
const origin = 'chrome-extension://ocglhjclnhfbgbccffinhioaangigioa'
const clock = { now: () => new Date() }
const day = (count: number) => new Date(START + count * DAY)
const iso = (count: number) => day(count).toISOString()
const databases: DatabaseSync[] = []
/** Better Auth counts sign-ins by address, over every test. */
let addresses = 0
let events = 0
let logged: string[]
const errors = () => logged.filter((line) => line.includes('"level":"error"'))

const ended = (count: number) =>
  ({ closed: true, endedAt: day(count), status: 'ended' }) satisfies Partial<SubscriptionSnapshot>

/** Work that pauses, with the clock moved on for it and no waiting. */
async function finish<T>(work: Promise<T>): Promise<T> {
  let isDone = false
  const done = () => {
    isDone = true
  }
  work.then(done, done)
  while (!isDone) await vi.advanceTimersByTimeAsync(1000)
  return work
}

async function makeServer({ isConfigured = true } = {}) {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  databases.push(db)
  const mail: string[] = []
  const mailTo: string[] = []
  let mailFailure: boolean | Promise<void> = false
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
      mailReplyTo: 'owner@example.com',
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
      send: async ({ text, to }) => {
        if (typeof mailFailure === 'object') await mailFailure
        else if (mailFailure) throw new Error('No mail')
        mail.push(text)
        mailTo.push(to)
      },
    },
    objectStore: {
      delete: async () => undefined,
      get: async () => undefined,
      list: async () => [],
      put: async () => undefined,
    },
    ...(isConfigured ? { stripe } : {}),
    sweeps,
  })

  const signIn = async (email = EMAIL) => {
    const clientIp = `203.0.113.${(addresses += 1)}`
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
    const get = async (path: string) =>
      (await (
        await app.request(path, { headers: { authorization: `Bearer ${token}` } })
      ).json()) as { pending: boolean; tag: string }
    return { get, id }
  }

  /** What Stripe has of a subscription, changed with no event of it. */
  const change = (over: Partial<SubscriptionSnapshot>, id = 'sub_1') => {
    const before: SubscriptionSnapshot = stripe.subscriptions.get(id) ?? {
      accountId: null,
      cancelsAt: null,
      closed: false,
      customerId: 'cus_1',
      endedAt: null,
      id,
      periodEnd: day(31),
      priceId: fakePrices.monthly,
      refund: null,
      status: 'active',
    }
    stripe.subscriptions.set(id, { ...before, ...over })
  }
  const send = async (id = 'sub_1') => {
    const payload = JSON.stringify({
      api_version: STRIPE_API_VERSION,
      data: { object: { id, object: 'subscription' } },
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
  const entitlements = new Entitlements(db, clock)
  const asked = vi.spyOn(stripe, 'getSubscription')
  return {
    asked: () => asked.mock.calls.map(([id]) => id),
    change,
    db,
    entitlements,
    failMail: (how: typeof mailFailure) => {
      mailFailure = how
    },
    forget: () => asked.mockClear(),
    mail: () => mail.filter((_text, index) => mailTo[index] === 'owner@example.com'),
    send,
    signIn,
    stripe,
    sweep: () => finish(sweeps.run()),
    sweeps,
  }
}

/** A server with an account that pays, as an event has told it. */
async function makePaid() {
  const server = await makeServer()
  const account = await server.signIn()
  server.change({ accountId: account.id })
  expect(await server.send()).toBe(200)
  const view = () => server.entitlements.view(account.id)
  expect(view().state).toBe('active')
  const tag = async () => (await account.get('/v1/sync')).tag
  logged = []
  server.forget()
  return { ...server, account, tag, view }
}

/** What the last sweep said it did. */
const counts = () => {
  const { changed, checked, failed } = JSON.parse(
    logged.filter((line) => line.includes('"checked"')).at(-1) ?? '{}',
  ) as Record<string, number>
  return { changed, checked, failed }
}

beforeEach(() => {
  vi.useFakeTimers({ now: START, toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  logged = []
  for (const method of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...words) => {
      logged.push(words.map(String).join(' '))
    })
  }
})

afterEach(() => {
  for (const db of databases.splice(0)) if (db.isOpen) db.close()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('what the webhook missed', () => {
  it('finds a cancellation', async () => {
    const { change, sweep, view } = await makePaid()
    change(ended(3))
    await sweep()
    expect(view()).toMatchObject({ endedAt: iso(3), state: 'ended' })
    expect(counts()).toEqual({ changed: 1, checked: 1, failed: 0 })
  })

  it('finds a renewal', async () => {
    const { change, sweep, view } = await makePaid()
    change({ periodEnd: day(59) })
    await sweep()
    expect(view()).toMatchObject({ periodEnd: iso(59), state: 'active' })
  })

  it('finds a refund, and has Stripe cancel', async () => {
    const { change, stripe, sweep, view } = await makePaid()
    change({ refund: { at: day(2) } })
    vi.setSystemTime(day(3))
    await sweep()
    expect(view()).toMatchObject({ endedAt: iso(2), state: 'ended' })
    expect(stripe.subscriptions.get('sub_1')?.closed).toBe(true)
  })

  it('finds a first payment, on any page, and lets a waiting device in', async () => {
    const server = await makeServer()
    const account = await server.signIn()
    await server.signIn()
    await server.signIn()
    const waiting = await server.signIn()
    expect((await waiting.get('/v1/me')).pending).toBe(true)
    server.stripe.pageSize = 1
    // Of something else that is sold with the same Stripe account.
    server.change({ accountId: null }, 'sub_other_1')
    server.change({ accountId: null }, 'sub_other_2')
    server.change({ accountId: account.id }, 'sub_ours')
    await server.sweep()
    expect(server.entitlements.view(account.id)).toMatchObject({ state: 'active' })
    expect((await waiting.get('/v1/me')).pending).toBe(false)
    expect(server.asked()).toEqual(['sub_ours'])
    expect(errors()).toEqual([])
  })

  it('looks 35 days back for a first payment', async () => {
    const { asked, change, stripe, sweep } = await makePaid()
    change({ accountId: 'account_made_up' }, 'sub_older')
    change({ accountId: 'account_made_up' }, 'sub_newer')
    stripe.created.set('sub_older', day(-36))
    stripe.created.set('sub_newer', day(-34))
    await sweep()
    expect(asked()).toEqual(['sub_1', 'sub_newer'])
  })

  it('ends a row that an older database has as active', async () => {
    const { change, db, sweep, view } = await makePaid()
    // The row as the dump had it, and Stripe since long past it.
    const row = db.prepare('SELECT * FROM subscription').get()
    change(ended(5))
    await sweep()
    const columns = Object.keys(row!)
    db.exec('DELETE FROM subscription')
    db.prepare(
      `INSERT INTO subscription (${columns.join()}) VALUES (${columns.map(() => '?').join()})`,
    ).run(...Object.values(row!))
    expect(view().state).toBe('active')
    await sweep()
    expect(view()).toMatchObject({ endedAt: iso(5), state: 'ended' })
  })

  it.each(['active', 'ended'] as const)(
    'finishes a refund whose cancel failed, of one that Stripe has as %s',
    async (status) => {
      const { asked, change, forget, send, stripe, sweep, view } = await makePaid()
      const cancel = vi
        .spyOn(stripe, 'cancelSubscription')
        .mockRejectedValue(new StripeFailure(500))
      // `ended` and not closed is what Stripe calls unpaid.
      change({ refund: { at: day(0) }, status })
      expect(await send()).toBe(500)
      expect(view().state).toBe('ended')
      await sweep()
      expect(counts()).toEqual({ changed: 0, checked: 1, failed: 1 })
      cancel.mockRestore()
      await sweep()
      expect(stripe.subscriptions.get('sub_1')?.closed).toBe(true)
      forget()
      await sweep()
      expect(asked()).toEqual([])
    },
  )

  it('cancels what a deleted account would go on paying for', async () => {
    const { account, db, stripe, sweep } = await makePaid()
    deleteAccount(db, account.id, new Date())
    await sweep()
    expect(stripe.subscriptions.get('sub_1')?.closed).toBe(true)
  })
})

describe('a dispute whose event was missed', () => {
  const lose = (stripe: FakeStripeGateway, count = 1) => {
    stripe.created.set('dp_1', day(count))
    stripe.disputes.set('dp_1', { lost: true, paymentId: 'pi_1' })
    stripe.payments.set('pi_1', 'sub_1')
  }

  it('ends the plan when it was lost, once, though Stripe has the plan as paid', async () => {
    const { asked, forget, stripe, sweep, tag, view } = await makePaid()
    lose(stripe)
    vi.setSystemTime(day(3))
    await sweep()
    expect(view().state).toBe('ended')
    expect(stripe.subscriptions.get('sub_1')?.closed).toBe(true)
    expect(counts()).toEqual({ changed: 1, checked: 2, failed: 0 })
    const before = await tag()
    forget()
    await sweep()
    expect(asked()).toEqual([])
    expect(await tag()).toBe(before)
  })

  it.each([
    ['won', { lost: false, paymentId: 'pi_1' }],
    ['over a payment of something else', { lost: true, paymentId: 'pi_other' }],
  ])('changes nothing when it was %s', async (_how, dispute) => {
    const { stripe, sweep, view } = await makePaid()
    lose(stripe)
    stripe.disputes.set('dp_1', dispute)
    await sweep()
    expect(view().state).toBe('active')
  })

  it('leaves a subscription that is not on record', async () => {
    const { change, stripe, sweep } = await makePaid()
    change({ accountId: null }, 'sub_other')
    lose(stripe)
    stripe.payments.set('pi_1', 'sub_other')
    await sweep()
    expect(stripe.subscriptions.get('sub_other')?.closed).toBe(false)
    expect(counts()).toMatchObject({ checked: 1 })
  })

  it.each([
    [179, 'ended'],
    [181, 'active'],
  ])('looks 180 days back: %i days', async (count, state) => {
    const { stripe, sweep, view } = await makePaid()
    lose(stripe, 0)
    vi.setSystemTime(day(count))
    await sweep()
    expect(view().state).toBe(state)
  })

  it('leaves that of another account when only one is asked about', async () => {
    const { account, change, db, entitlements, send, signIn, stripe, view } = await makePaid()
    const other = await signIn('other@example.com')
    change({ accountId: other.id, customerId: 'cus_2' }, 'sub_2')
    await send('sub_2')
    lose(stripe)
    const devices = new Devices(db, () => 3, clock)
    const subscriptions = new Subscriptions({
      clock,
      db,
      devices,
      entitlements,
      prices: fakePrices,
      stripe,
    })
    const reconciler = new StripeReconciler({ clock, entitlements, stripe, subscriptions })
    await finish(reconciler.run({ accountId: other.id }))
    expect(view().state).toBe('active')
    await finish(reconciler.run({ accountId: account.id }))
    expect(view().state).toBe('ended')
  })

  it.each([
    ['listLostPayments', 'The list of lost disputes failed'],
    ['findSubscription', 'What a lost dispute was over could not be found'],
  ] as const)('counts and logs a failure of %s', async (method, message) => {
    const { stripe, sweep } = await makePaid()
    lose(stripe)
    vi.spyOn(stripe, method).mockRejectedValue(new StripeFailure(500))
    await sweep()
    expect(counts()).toEqual({ changed: 0, checked: 1, failed: 1 })
    expect(errors().join()).toContain(message)
  })
})

describe('an account that pays twice', () => {
  const payAgain = async () => {
    const server = await makePaid()
    server.change({ accountId: server.account.id }, 'sub_2')
    return server
  }

  it('is told to the owner by email, once, and nothing is cancelled', async () => {
    const { mail, send, stripe, sweep } = await payAgain()
    await Promise.all([send('sub_2'), send()])
    await sweep()
    expect(mail()).toHaveLength(1)
    expect(mail()[0]).toContain('https://dashboard.stripe.com/subscriptions/sub_1')
    expect(mail()[0]).toContain('https://dashboard.stripe.com/subscriptions/sub_2')
    expect(mail()[0]).not.toContain(EMAIL)
    expect([...stripe.subscriptions.values()].some(({ closed }) => closed)).toBe(false)
  })

  it('is as the email says once one is refunded', async () => {
    const { change, send, stripe, view } = await payAgain()
    await send('sub_2')
    change({ refund: { at: day(0) } }, 'sub_1')
    await send()
    expect(stripe.subscriptions.get('sub_1')?.closed).toBe(true)
    expect(stripe.subscriptions.get('sub_2')?.closed).toBe(false)
    expect(view().state).toBe('active')
  })

  it('is told again when a third is paid for', async () => {
    const { account, change, mail, send } = await payAgain()
    await send('sub_2')
    change({ accountId: account.id }, 'sub_3')
    await send('sub_3')
    expect(mail()).toHaveLength(2)
    expect(mail()[1]).toContain('sub_3')
  })

  it('takes its event though the email fails, and is told of at night', async () => {
    const { failMail, mail, send, sweep } = await payAgain()
    failMail(true)
    expect(await send('sub_2')).toBe(200)
    expect(mail()).toEqual([])
    expect(errors().join()).toContain('The email about it failed')
    failMail(false)
    await sweep()
    expect(mail()).toHaveLength(1)
  })

  it('takes its event though the email does not end, after five seconds', async () => {
    const limit = new AbortController()
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal)
    const { failMail, mail, send, sweep } = await payAgain()
    let release = () => undefined as void
    failMail(
      new Promise((resolve) => {
        release = resolve
      }),
    )
    let status: number | undefined
    const sent = send('sub_2').then((value) => {
      status = value
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(status).toBeUndefined()
    expect(timeout).toHaveBeenCalledWith(5000)
    limit.abort(new Error('Timed out'))
    await sent
    expect(status).toBe(200)
    // It arrives after all, and is not sent again.
    release()
    await sweep()
    expect(mail()).toHaveLength(1)
  })

  it('leaves nothing of itself when the account is deleted', async () => {
    const { account, db, send } = await payAgain()
    await send('sub_2')
    const count = () => db.prepare('SELECT count(*) AS n FROM paid_twice_email').get()
    expect(count()).toEqual({ n: 1 })
    deleteAccount(db, account.id, day(1))
    expect(count()).toEqual({ n: 0 })
  })
})

describe('a sweep with nothing to do', () => {
  it('changes nothing the second time, and no sync tag', async () => {
    const { change, db, sweep, tag } = await makePaid()
    // Unpaid, of which Stripe has no date: it must not move to now each night.
    change({ status: 'ended' })
    await sweep()
    expect(counts()).toMatchObject({ changed: 1 })
    const before = await tag()
    const row = () => db.prepare('SELECT ended_at, updated_at FROM subscription').get()
    const wrote = row()
    vi.setSystemTime(day(1))
    await sweep()
    expect(counts()).toEqual({ changed: 0, checked: 1, failed: 0 })
    expect(row()).toEqual(wrote)
    expect(await tag()).toBe(before)
  })

  it('does not ask about one that is closed, and hears of its closing without a new tag', async () => {
    const { asked, change, forget, sweep, tag } = await makePaid()
    change({ endedAt: day(0), status: 'ended' })
    await sweep()
    const before = await tag()
    change({ closed: true })
    await sweep()
    expect(await tag()).toBe(before)
    forget()
    await sweep()
    expect(asked()).toEqual([])
    expect(counts()).toEqual({ changed: 0, checked: 0, failed: 0 })
  })

  it('is not there when Stripe is not configured', async () => {
    const { stripe, sweep } = await makeServer({ isConfigured: false })
    const list = vi.spyOn(stripe, 'listSubscriptions')
    await sweep()
    expect(list).not.toHaveBeenCalled()
    expect(logged).toEqual([])
  })
})

describe('a sweep that meets a failure', () => {
  it('logs the subscription that fails, and goes on with the rest', async () => {
    const { change, send, signIn, stripe, sweep } = await makePaid()
    const second = await signIn('second@example.com')
    const third = await signIn('third@example.com')
    change({ accountId: second.id }, 'sub_2')
    expect(await send('sub_2')).toBe(200)
    change({ accountId: third.id }, 'sub_3')
    change(ended(1), 'sub_2')
    stripe.subscriptions.delete('sub_1')
    logged = []
    await sweep()
    expect(counts()).toEqual({ changed: 2, checked: 3, failed: 1 })
    expect(errors().map((line) => JSON.parse(line) as object)).toEqual([
      {
        error: 'StripeFailure HTTP_404',
        level: 'error',
        message: 'Failed',
        source: 'stripe',
        subscription: 'sub_1',
        type: 'reconcile',
      },
    ])
  })

  it('counts a list that Stripe does not give, after those on record', async () => {
    const { change, stripe, sweep, view } = await makePaid()
    change(ended(1))
    vi.spyOn(stripe, 'listSubscriptions').mockRejectedValue(new StripeFailure(500))
    await sweep()
    expect(view().state).toBe('ended')
    expect(counts()).toEqual({ changed: 1, checked: 1, failed: 1 })
    expect(errors().join()).toContain('StripeFailure HTTP_500')
  })
})

describe('the pace', () => {
  it('leaves a second before each call, the pages of the list included', async () => {
    const { account, change, stripe, sweeps } = await makePaid()
    const times: string[] = []
    change({ accountId: account.id }, 'sub_2')
    change({ accountId: account.id }, 'sub_3')
    stripe.pageSize = 2
    stripe.disputes.set('dp_1', { lost: true, paymentId: 'pi_1' })
    stripe.payments.set('pi_1', 'sub_1')
    const { findSubscription, getSubscription, listLostPayments, listSubscriptions } = stripe
    const at = () => (Date.now() - START) / 1000
    stripe.getSubscription = async (id) => {
      times.push(`${id} ${at()}`)
      return getSubscription.call(stripe, id)
    }
    stripe.listSubscriptions = async (since, after) => {
      times.push(`list ${at()}`)
      return listSubscriptions.call(stripe, since, after)
    }
    stripe.listLostPayments = async (since) => {
      times.push(`lost ${at()}`)
      return listLostPayments.call(stripe, since)
    }
    stripe.findSubscription = async (id) => {
      times.push(`find ${at()}`)
      return findSubscription.call(stripe, id)
    }
    await finish(sweeps.run())
    // The last is asked about twice, as the dispute ends it.
    expect(times.filter((_time, index) => index < 8)).toEqual([
      'sub_1 1',
      'list 2',
      'sub_2 3',
      'list 4',
      'sub_3 5',
      'lost 6',
      'find 7',
      'sub_1 8',
    ])
  })
})

/** Has the next answer about a subscription, read already, wait on its way here. */
function holdNext(stripe: FakeStripeGateway) {
  let release = () => undefined as void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const { getSubscription } = stripe
  let isAsked = false
  stripe.getSubscription = async (id) => {
    stripe.getSubscription = getSubscription
    const answer = await getSubscription.call(stripe, id)
    isAsked = true
    await held
    return answer
  }
  return { isAsked: () => isAsked, release }
}

describe('an event in the middle of a sweep', () => {
  it('waits for the sweep to be done with its subscription, and is not undone by it', async () => {
    const { change, send, stripe, sweeps, view } = await makePaid()
    const { isAsked, release } = holdNext(stripe)
    const run = sweeps.run()
    while (!isAsked()) await vi.advanceTimersByTimeAsync(1000)
    change(ended(1))
    const sent = send()
    await vi.advanceTimersByTimeAsync(0)
    expect(view().state).toBe('active')
    release()
    expect(await sent).toBe(200)
    expect(view().state).toBe('ended')
    await finish(run)
    expect(view().state).toBe('ended')
  })
})

describe('a second process', () => {
  /** As the command has them: the same rows, and no turns in common. */
  function makeSecond({ db, stripe }: Awaited<ReturnType<typeof makePaid>>) {
    const entitlements = new Entitlements(db, clock)
    const devices = new Devices(db, (id) => entitlements.capabilities(id).devices, clock)
    const subscriptions = new Subscriptions({
      clock,
      db,
      devices,
      entitlements,
      prices: fakePrices,
      stripe,
    })
    return new StripeReconciler({ clock, entitlements, stripe, subscriptions })
  }

  it('does not put an old answer over what was recorded while it asked', async () => {
    const server = await makePaid()
    const { change, send, stripe, view } = server
    const { isAsked, release } = holdNext(stripe)
    const run = makeSecond(server).run()
    while (!isAsked()) await vi.advanceTimersByTimeAsync(1000)
    change(ended(1))
    expect(await send()).toBe(200)
    release()
    expect(await finish(run)).toEqual({ changed: 0, checked: 1, failed: 0 })
    expect(view()).toMatchObject({ endedAt: iso(1), state: 'ended' })
  })

  it('nor when what was recorded meanwhile was the same as before', async () => {
    const server = await makePaid()
    const { change, send, stripe, view } = server
    change({ cancelsAt: day(31) })
    const { isAsked, release } = holdNext(stripe)
    const run = makeSecond(server).run()
    while (!isAsked()) await vi.advanceTimersByTimeAsync(1000)
    change({ cancelsAt: null })
    expect(await send()).toBe(200)
    release()
    await finish(run)
    expect(view().cancelsAt).toBeNull()
  })

  it('nor over a first payment that was recorded meanwhile', async () => {
    const server = await makePaid()
    const { account, change, db, send, stripe, view } = server
    db.exec('DELETE FROM subscription')
    const { isAsked, release } = holdNext(stripe)
    const run = makeSecond(server).run()
    while (!isAsked()) await vi.advanceTimersByTimeAsync(1000)
    change({ accountId: account.id, periodEnd: day(59) })
    expect(await send()).toBe(200)
    release()
    await finish(run)
    expect(view().periodEnd).toBe(iso(59))
  })

  it('gives up on one that others keep recording, and leaves theirs', async () => {
    const server = await makePaid()
    const { entitlements, stripe, view } = server
    const { getSubscription } = stripe
    stripe.getSubscription = async (id) => {
      const answer = await getSubscription.call(stripe, id)
      entitlements.record({
        accountId: answer.accountId!,
        cancelsAt: null,
        customerId: 'cus_1',
        endedAt: null,
        periodEnd: day(90),
        plan: 'monthly',
        refundedAt: null,
        status: 'active',
        subscriptionId: id,
      })
      return answer
    }
    expect(await finish(makeSecond(server).run())).toEqual({ changed: 0, checked: 1, failed: 1 })
    expect(errors().join()).toContain('CrossedError')
    expect(view().periodEnd).toBe(iso(90))
  })
})

describe('stopping a sweep', () => {
  it.each(['paused', 'asking'])('ends at once while it is %s, and writes nothing', async (when) => {
    const { change, db, stripe, sweeps, view } = await makePaid()
    change(ended(1))
    const { isAsked, release } = holdNext(stripe)
    const run = sweeps.run()
    if (when === 'asking') while (!isAsked()) await vi.advanceTimersByTimeAsync(1000)
    await sweeps.stop()
    await run
    expect(view().state).toBe('active')
    expect(errors()).toEqual([])
    // An answer that comes after finds no database, and must not look for one.
    db.close()
    const prepare = vi.spyOn(db, 'prepare')
    release()
    await vi.advanceTimersByTimeAsync(5000)
    expect(prepare).not.toHaveBeenCalled()
  })

  it('ends at once while it waits for the list', async () => {
    const { stripe, sweeps } = await makePaid()
    const list = vi.spyOn(stripe, 'listSubscriptions').mockReturnValue(new Promise(() => undefined))
    const run = sweeps.run()
    while (list.mock.calls.length === 0) await vi.advanceTimersByTimeAsync(1000)
    await sweeps.stop()
    await run
    expect(errors()).toEqual([])
  })

  it('ends at once while it waits for an email to go', async () => {
    const { account, change, db, failMail, send, sweeps } = await makePaid()
    change({ accountId: account.id }, 'sub_2')
    failMail(true)
    await send('sub_2')
    logged = []
    let release = () => undefined as void
    failMail(
      new Promise((resolve) => {
        release = resolve
      }),
    )
    const run = sweeps.run()
    // It logs that there are two, and then has the email sent.
    while (errors().length === 0) await vi.advanceTimersByTimeAsync(1000)
    await sweeps.stop()
    await run
    expect(errors()).toHaveLength(1)
    const prepare = vi.spyOn(db, 'prepare')
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(prepare).not.toHaveBeenCalled()
  })

  it('ends at once while it waits for its turn behind an event', async () => {
    const { asked, change, forget, send, stripe, sweeps } = await makePaid()
    change({ periodEnd: day(59) })
    const { isAsked, release } = holdNext(stripe)
    const sent = send()
    while (!isAsked()) await vi.advanceTimersByTimeAsync(0)
    const run = sweeps.run()
    await vi.advanceTimersByTimeAsync(1000)
    await sweeps.stop()
    await run
    forget()
    release()
    expect(await sent).toBe(200)
    await vi.advanceTimersByTimeAsync(0)
    expect(asked()).toEqual([])
  })
})
