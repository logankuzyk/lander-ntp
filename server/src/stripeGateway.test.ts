import { readFileSync } from 'node:fs'
import { inspect } from 'node:util'
import Stripe from 'stripe'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { type BillingConfig, fakeWebhookSecret } from './config.js'
import { errorKind } from './errors.js'
import {
  type CheckoutParams,
  createStripeAdapter,
  createStripeGateway,
  FakeStripeGateway,
  STRIPE_API_VERSION,
  StripeFailure,
  type SubscriptionSnapshot,
} from './stripeGateway.js'

// Made up, and shaped like no real key.
const KEY = 'sk_test_made_up'
const EMAIL = 'person@example.com'
const params = {
  customer_email: EMAIL,
  line_items: [{ price: 'price_made_up', quantity: 1 }],
  managed_payments: { enabled: true },
  mode: 'subscription',
  subscription_data: { metadata: { accountId: 'account-1' } },
} satisfies CheckoutParams

type Fetch = typeof globalThis.fetch

const stripeObject = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../test/stripe/${name}.json`, import.meta.url), 'utf8'),
  ) as object

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    // Stripe's word for not asking again, so that these tests do not wait to.
    headers: {
      'content-type': 'application/json',
      'stripe-notice': `A notice for ${EMAIL} with ${KEY}`,
      'stripe-should-retry': 'false',
    },
    status,
  })

/** An adapter whose requests are kept, and answered by `answer`: nothing reaches the network. */
function makeAdapter(answer: Fetch, timeoutMs?: number) {
  const fetch = vi.fn(answer)
  const gateway = createStripeAdapter(KEY, { fetch, timeoutMs })
  const request = (index = 0) => {
    const [url, init] = fetch.mock.calls[index] ?? []
    return { body: init?.body, headers: new Headers(init?.headers), method: init?.method, url }
  }
  return { fetch, gateway, request }
}

/** Everything about an error that a log or a caller could show. */
const inside = (error: unknown): string => inspect(error, { depth: null, showHidden: true })

let logged: string[]

beforeEach(() => {
  logged = []
  for (const method of ['debug', 'error', 'info', 'log', 'warn'] as const) {
    vi.spyOn(console, method).mockImplementation((...words) => {
      logged.push(words.map(String).join(' '))
    })
  }
  vi.spyOn(process, 'emitWarning').mockImplementation((warning) => {
    logged.push(String(warning))
  })
  // Whatever a test forgets to stub must not go out.
  vi.stubGlobal('fetch', () => Promise.reject(new Error('No network in tests')))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the Stripe adapter', () => {
  it('uses the version the SDK is written for, which the README states', () => {
    expect(STRIPE_API_VERSION).toBe(Stripe.API_VERSION)
    expect(STRIPE_API_VERSION >= '2025-03-31').toBe(true)
    expect(readFileSync(new URL('../README.md', import.meta.url), 'utf8')).toContain(
      `\`${STRIPE_API_VERSION}\``,
    )
  })

  it('starts a session', async () => {
    const { fetch, gateway, request } = makeAdapter(async () =>
      json({ id: 'cs_1', object: 'checkout.session', url: 'https://checkout.example/cs_1' }),
    )
    expect(await gateway.createCheckoutSession(params, 'one-key')).toEqual({
      url: 'https://checkout.example/cs_1',
    })
    expect(fetch).toHaveBeenCalledOnce()
    const { body, headers, method, url } = request()
    expect(method).toBe('POST')
    expect(url).toBe('https://api.stripe.com/v1/checkout/sessions')
    expect(headers.get('authorization')).toBe(`Bearer ${KEY}`)
    expect(headers.get('content-type')).toBe('application/x-www-form-urlencoded')
    expect(headers.get('idempotency-key')).toBe('one-key')
    expect(headers.get('stripe-version')).toBe(STRIPE_API_VERSION)
    expect(Object.fromEntries(new URLSearchParams(String(body)))).toEqual({
      customer_email: EMAIL,
      'line_items[0][price]': 'price_made_up',
      'line_items[0][quantity]': '1',
      'managed_payments[enabled]': 'true',
      mode: 'subscription',
      'subscription_data[metadata][accountId]': 'account-1',
    })
  })

  it('prints nothing that Stripe says beside its answer', async () => {
    const { gateway } = makeAdapter(async () => json({ url: 'https://checkout.example' }))
    await gateway.createCheckoutSession(params, 'one-key')
    expect(logged).toEqual([])
  })

  it('gives up on a try after ten seconds', async () => {
    const wait = vi.spyOn(globalThis, 'setTimeout')
    const { gateway } = makeAdapter(async () => json({ url: 'https://checkout.example' }))
    await gateway.createCheckoutSession(params, 'one-key')
    expect(wait.mock.calls.map(([, delay]) => delay)).toEqual([10_000])
  })

  it('sends Stripe no measurements of the request before', async () => {
    const { gateway, request } = makeAdapter(async () => json({ url: 'https://checkout.example' }))
    await gateway.createCheckoutSession(params, 'one-key')
    await gateway.createCheckoutSession(params, 'another-key')
    expect(request(1).headers.get('x-stripe-client-telemetry')).toBeNull()
  })

  const price = {
    currency: 'usd',
    id: 'price_made_up',
    object: 'price',
    recurring: { interval: 'month', interval_count: 1 },
    tax_behavior: 'exclusive',
    unit_amount: 300,
  }
  const read = {
    amount: 300,
    currency: 'usd',
    interval: 'month',
    intervalCount: 1,
    productName: 'Lander Plus',
    taxBehavior: 'exclusive',
    taxCode: 'txcd_1',
  }
  const product = { id: 'prod_1', name: 'Lander Plus', object: 'product', tax_code: 'txcd_1' }

  it.each([
    ['its product', { ...price, product }, read],
    [
      'no tax code',
      { ...price, product: { ...product, tax_code: null } },
      { ...read, taxCode: null },
    ],
    [
      'a deleted product',
      { ...price, product: { deleted: true, id: 'prod_1', object: 'product' } },
      { ...read, productName: null, taxCode: null },
    ],
    [
      'no interval, as for a single payment',
      { ...price, product, recurring: null },
      { ...read, interval: null, intervalCount: null },
    ],
  ])('gets a price with %s', async (_name, answer, expected) => {
    const { gateway, request } = makeAdapter(async () => json(answer))
    expect(await gateway.getPrice('price_made_up')).toEqual(expected)
    const { headers, method, url } = request()
    expect(method).toBe('GET')
    expect(decodeURIComponent(String(url))).toBe(
      'https://api.stripe.com/v1/prices/price_made_up?expand[0]=product',
    )
    expect(headers.get('stripe-version')).toBe(STRIPE_API_VERSION)
  })

  const refusal = (type: string) => ({
    error: { message: `No such customer: ${EMAIL}, with ${KEY}`, param: EMAIL, type },
  })
  /** Never answers, and ends as a real one does when it is given up on. */
  const silence: Fetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error))
    })

  it.each<[string, Fetch, string]>([
    ['a 400', async () => json(refusal('invalid_request_error'), 400), 'HTTP_400'],
    ['a 401', async () => json(refusal('invalid_request_error'), 401), 'HTTP_401'],
    ['a 402', async () => json(refusal('card_error'), 402), 'HTTP_402'],
    ['a 429', async () => json(refusal('rate_limit_error'), 429), 'HTTP_429'],
    ['a 500', async () => json(refusal('api_error'), 500), 'HTTP_500'],
    ['a page that is not JSON', async () => new Response(`<p>${EMAIL}</p>`), 'NO_ANSWER'],
    ['a timeout', silence, 'NO_ANSWER'],
    [
      'a dropped connection',
      () => Promise.reject(new TypeError(`fetch failed for ${EMAIL} with ${KEY}`)),
      'NO_ANSWER',
    ],
  ])('turns %s into an error of ours that tells nothing', async (_name, answer, code) => {
    const { fetch, gateway } = makeAdapter(answer, 20)
    const calls = [
      () => gateway.createCheckoutSession(params, 'one-key'),
      () => gateway.getPrice('price_made_up'),
      () => gateway.getSubscription('sub_made_up'),
      () => gateway.findSubscription('pi_made_up'),
      () => gateway.getDispute('dp_made_up'),
      () => gateway.cancelSubscription('sub_made_up'),
      () => gateway.listSubscriptions(new Date('2027-01-01')),
    ]
    for (const call of calls) {
      const error: unknown = await call().then(
        () => undefined,
        (reason: unknown) => reason,
      )
      expect(error).toBeInstanceOf(StripeFailure)
      expect(errorKind(error)).toBe(`StripeFailure ${code}`)
      for (const secret of [KEY, EMAIL, 'No such customer', 'price_made_up']) {
        expect(inside(error)).not.toContain(secret)
        expect(logged.join('\n')).not.toContain(secret)
      }
    }
    // Once each, and at most one more try. Cancelling looks at the subscription when it fails.
    expect(fetch.mock.calls.length).toBeLessThanOrEqual(2 * (calls.length + 1))
  })

  it('asks again once, under the same key, when Stripe does not answer', async () => {
    const { fetch, gateway, request } = makeAdapter(
      vi
        .fn<Fetch>()
        .mockRejectedValueOnce(new TypeError('fetch failed'))
        .mockResolvedValueOnce(json({ url: 'https://checkout.example/cs_1' })),
    )
    await gateway.createCheckoutSession(params, 'one-key')
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(request(1).headers.get('idempotency-key')).toBe('one-key')
  })

  // What each answer means is in `stripeEvents.test.ts`. This is what is asked.
  it('asks for a subscription, and for the payment of its last period', async () => {
    const answers: Record<string, unknown> = {
      '/v1/disputes': { data: [stripeObject('dispute')] },
      '/v1/invoice_payments': {
        data: [
          {
            ...stripeObject('invoicePayment'),
            payment: {
              payment_intent: {
                ...stripeObject('paymentIntent'),
                latest_charge: { ...stripeObject('charge'), disputed: true },
              },
              type: 'payment_intent',
            },
          },
        ],
      },
      '/v1/invoices': { data: [stripeObject('invoice')] },
      '/v1/subscriptions/sub_made_up': stripeObject('subscription'),
    }
    const { fetch, gateway } = makeAdapter(async (url) =>
      json(answers[new URL(String(url)).pathname]),
    )
    expect(await gateway.getSubscription('sub_made_up')).toEqual({
      accountId: 'account_made_up',
      cancelsAt: null,
      closed: false,
      customerId: 'cus_made_up',
      endedAt: null,
      id: 'sub_made_up',
      periodEnd: new Date('2027-02-01'),
      priceId: 'price_made_up_monthly',
      refund: { at: null },
      status: 'active',
    })
    expect(fetch.mock.calls.map(([url]) => decodeURIComponent(String(url)))).toEqual([
      'https://api.stripe.com/v1/subscriptions/sub_made_up',
      'https://api.stripe.com/v1/invoices?limit=100&status=paid&subscription=sub_made_up',
      'https://api.stripe.com/v1/invoice_payments?expand[0]=data.payment.payment_intent.latest_charge&invoice=in_made_up&limit=100',
      'https://api.stripe.com/v1/disputes?charge=ch_made_up&limit=100',
    ])
  })

  it('gets the charge of a payment that has no PaymentIntent', async () => {
    const answers: Record<string, unknown> = {
      '/v1/charges/ch_made_up': { ...stripeObject('charge'), amount_refunded: 300 },
      '/v1/invoice_payments': {
        data: [
          { ...stripeObject('invoicePayment'), payment: { charge: 'ch_made_up', type: 'charge' } },
        ],
      },
      '/v1/invoices': { data: [stripeObject('invoice')] },
      '/v1/refunds': { data: [stripeObject('refund')] },
      '/v1/subscriptions/sub_made_up': stripeObject('subscription'),
    }
    const { gateway } = makeAdapter(async (url) => json(answers[new URL(String(url)).pathname]))
    const { refund } = await gateway.getSubscription('sub_made_up')
    expect(refund).toEqual({ at: new Date('2027-01-01') })
  })

  it('asks for the subscriptions made since a time, closed ones too, page by page', async () => {
    const other = { ...stripeObject('subscription'), id: 'sub_other', metadata: {} }
    const { fetch, gateway } = makeAdapter(
      vi
        .fn<Fetch>()
        .mockResolvedValueOnce(
          json({ data: [stripeObject('subscription'), other], has_more: true }),
        )
        .mockResolvedValueOnce(json({ data: [], has_more: false })),
    )
    const since = new Date('2027-01-01')
    expect(await gateway.listSubscriptions(since)).toEqual({
      next: 'sub_other',
      subscriptions: [
        { accountId: 'account_made_up', id: 'sub_made_up' },
        { accountId: null, id: 'sub_other' },
      ],
    })
    expect(await gateway.listSubscriptions(since, 'sub_other')).toEqual({
      next: undefined,
      subscriptions: [],
    })
    const address = `https://api.stripe.com/v1/subscriptions?created[gte]=${since.getTime() / 1000}&limit=100`
    expect(fetch.mock.calls.map(([url]) => decodeURIComponent(String(url)))).toEqual([
      `${address}&status=all`,
      `${address}&starting_after=sub_other&status=all`,
    ])
  })

  /** Answers each list one thing at a time, so that whoever reads one page misses the rest. */
  const inPages =
    (
      answers: Record<
        string,
        { [field: string]: unknown; id: string }[] | (object & { id: string })
      >,
    ): Fetch =>
    async (url) => {
      const { pathname, searchParams } = new URL(String(url))
      const answer = answers[pathname]
      if (!Array.isArray(answer)) return json(answer)
      const start = answer.findIndex(({ id }) => id === searchParams.get('starting_after')) + 1
      return json({ data: answer.slice(start, start + 1), has_more: start + 1 < answer.length })
    }
  const payment = (id: string, charge: object) => ({
    ...stripeObject('invoicePayment'),
    id,
    payment: {
      payment_intent: { ...stripeObject('paymentIntent'), latest_charge: charge },
      type: 'payment_intent',
    },
  })
  const charge = { ...stripeObject('charge'), id: 'ch_made_up' }
  const dispute = { ...stripeObject('dispute'), id: 'dp_1', status: 'won' }
  const lists = {
    '/v1/invoice_payments': [
      payment('inpay_1', { ...charge, id: 'ch_1' }),
      payment('inpay_2', { ...charge, amount_refunded: 300 }),
    ],
    '/v1/invoices': [
      { ...stripeObject('invoice'), amount_paid: 0, id: 'in_1' },
      { ...stripeObject('invoice'), id: 'in_2' },
    ],
    '/v1/refunds': [
      { ...stripeObject('refund'), created: Date.UTC(2027, 0, 1) / 1000, id: 're_1' },
      { ...stripeObject('refund'), created: Date.UTC(2027, 0, 5) / 1000, id: 're_2' },
    ],
    '/v1/subscriptions/sub_made_up': { ...stripeObject('subscription'), id: 'sub_made_up' },
  }

  it('finds a refund wherever it is in long lists', async () => {
    const { gateway } = makeAdapter(inPages(lists))
    const { refund } = await gateway.getSubscription('sub_made_up')
    expect(refund).toEqual({ at: new Date('2027-01-05') })
  })

  it('finds a lost dispute wherever it is in a long list', async () => {
    const { gateway } = makeAdapter(
      inPages({
        ...lists,
        '/v1/disputes': [dispute, { ...dispute, id: 'dp_2', status: 'lost' }],
        '/v1/invoice_payments': [payment('inpay_1', { ...charge, disputed: true })],
      }),
    )
    expect((await gateway.getSubscription('sub_made_up')).refund).toEqual({ at: null })
  })

  it('asks for the payments of the disputes opened since a time and lost, on every page', async () => {
    const { fetch, gateway } = makeAdapter(
      inPages({
        '/v1/disputes': [
          { ...dispute, payment_intent: 'pi_won' },
          { ...dispute, id: 'dp_2', payment_intent: 'pi_1', status: 'lost' },
          { ...dispute, id: 'dp_3', payment_intent: null, status: 'lost' },
          { ...dispute, id: 'dp_4', payment_intent: 'pi_2', status: 'lost' },
        ],
      }),
    )
    const since = new Date('2027-01-01')
    expect(await gateway.listLostPayments(since)).toEqual(['pi_1', 'pi_2'])
    expect(decodeURIComponent(String(fetch.mock.calls[0]?.[0]))).toBe(
      `https://api.stripe.com/v1/disputes?created[gte]=${since.getTime() / 1000}&limit=100`,
    )
  })

  it('finds what a payment was for wherever it is in a long list', async () => {
    const other = { ...stripeObject('invoice'), id: 'in_other', parent: null }
    const { gateway } = makeAdapter(
      inPages({
        '/v1/invoice_payments': [
          { ...stripeObject('invoicePayment'), id: 'inpay_1', invoice: other },
          { ...stripeObject('invoicePayment'), id: 'inpay_2', invoice: stripeObject('invoice') },
        ],
      }),
    )
    expect(await gateway.findSubscription('pi_made_up')).toBe('sub_made_up')
  })

  it('asks which subscription a payment was for', async () => {
    const { gateway, request } = makeAdapter(async () =>
      json({ data: [{ ...stripeObject('invoicePayment'), invoice: stripeObject('invoice') }] }),
    )
    expect(await gateway.findSubscription('pi_made_up')).toBe('sub_made_up')
    expect(decodeURIComponent(String(request().url))).toBe(
      'https://api.stripe.com/v1/invoice_payments?expand[0]=data.invoice&limit=100&payment[payment_intent]=pi_made_up&payment[type]=payment_intent',
    )
  })

  it.each([
    ['lost', 'pi_made_up', { lost: true, paymentId: 'pi_made_up' }],
    ['won', null, { lost: false, paymentId: undefined }],
  ])('reads a dispute that was %s', async (status, payment_intent, expected) => {
    const { gateway, request } = makeAdapter(async () =>
      json({ ...stripeObject('dispute'), payment_intent, status }),
    )
    expect(await gateway.getDispute('dp_made_up')).toEqual(expected)
    expect(String(request().url)).toBe('https://api.stripe.com/v1/disputes/dp_made_up')
  })

  it('cancels a subscription at once, with no last invoice', async () => {
    const { fetch, gateway, request } = makeAdapter(async () => json(stripeObject('subscription')))
    await gateway.cancelSubscription('sub_made_up')
    expect(fetch).toHaveBeenCalledOnce()
    const { body, method, url } = request()
    expect(method).toBe('DELETE')
    expect(String(url)).toBe('https://api.stripe.com/v1/subscriptions/sub_made_up')
    expect(body ?? '').toBe('')
  })

  it.each([
    ['canceled', true],
    ['active', false],
  ])('when Stripe refuses to cancel one that is %s, is content: %s', async (status, content) => {
    const { gateway } = makeAdapter(async (_url, init) =>
      init?.method === 'DELETE'
        ? json(refusal('invalid_request_error'), 404)
        : json({ ...stripeObject('subscription'), status }),
    )
    const cancelled = await gateway.cancelSubscription('sub_made_up').then(
      () => true,
      (error: unknown) => errorKind(error) !== 'StripeFailure HTTP_404',
    )
    expect(cancelled).toBe(content)
  })

  it('takes no event without the secret to check it with', () => {
    const { gateway } = makeAdapter(async () => json({}))
    const payload = JSON.stringify(stripeObject('event'))
    const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_other' })
    expect(gateway.verifyEvent(Buffer.from(payload), signature)).toBeUndefined()
  })

  it('opens a customer’s own page', async () => {
    const { gateway, request } = makeAdapter(async () =>
      json({ id: 'bps_1', object: 'billing_portal.session', url: 'https://billing.example/1' }),
    )
    expect(await gateway.createPortalSession('cus_1', 'https://lander.example/thanks')).toEqual({
      url: 'https://billing.example/1',
    })
    const { body, method, url } = request()
    expect(`${method} ${String(url)}`).toBe(
      'POST https://api.stripe.com/v1/billing_portal/sessions',
    )
    expect(Object.fromEntries(new URLSearchParams(String(body)))).toEqual({
      customer: 'cus_1',
      return_url: 'https://lander.example/thanks',
    })
  })

  it('fails when the session has no address to go to', async () => {
    const { gateway } = makeAdapter(async () => json({ id: 'cs_1', url: null }))
    await expect(gateway.createCheckoutSession(params, 'one-key')).rejects.toThrow(StripeFailure)
  })
})

describe('createStripeGateway', () => {
  const billing: BillingConfig = {
    checkoutTaxMode: 'managed_payments',
    fakeStripe: false,
    sellingEnabled: false,
    stripeMode: 'test',
  }

  it('gives the real one for a key, the fake when asked for, and otherwise none', () => {
    expect(createStripeGateway(undefined)).toBeUndefined()
    expect(createStripeGateway(billing)).toBeUndefined()
    expect(createStripeGateway({ ...billing, fakeStripe: true })).toBeInstanceOf(FakeStripeGateway)
    const real = createStripeGateway({ ...billing, secretKey: KEY })
    expect(real).toBeDefined()
    expect(real).not.toBeInstanceOf(FakeStripeGateway)
  })
})

describe('the fake Stripe', () => {
  const subscription: SubscriptionSnapshot = {
    accountId: 'account-1',
    cancelsAt: null,
    closed: false,
    customerId: 'cus_1',
    endedAt: null,
    id: 'sub_1',
    periodEnd: new Date('2027-02-01'),
    priceId: 'price_fake_monthly',
    refund: null,
    status: 'active',
  }

  it('keeps subscriptions, and cancels one once', async () => {
    const stripe = new FakeStripeGateway()
    stripe.subscriptions.set('sub_1', subscription)
    stripe.payments.set('pi_1', 'sub_1')
    stripe.disputes.set('dp_1', { lost: true, paymentId: 'pi_1' })
    expect(await stripe.getDispute('dp_1')).toEqual({ lost: true, paymentId: 'pi_1' })
    await expect(stripe.getDispute('dp_2')).rejects.toThrow(StripeFailure)
    expect(await stripe.findSubscription('pi_1')).toBe('sub_1')
    expect(await stripe.findSubscription('pi_2')).toBeUndefined()
    await stripe.cancelSubscription('sub_1')
    const cancelled = await stripe.getSubscription('sub_1')
    expect(cancelled).toMatchObject({ closed: true, status: 'ended' })
    await stripe.cancelSubscription('sub_1')
    expect(await stripe.getSubscription('sub_1')).toBe(cancelled)
    await expect(stripe.getSubscription('sub_2')).rejects.toThrow(StripeFailure)
  })

  it('takes an event that is signed with its own secret', () => {
    const payload = JSON.stringify({
      ...stripeObject('event'),
      data: { object: stripeObject('subscription') },
    })
    const verify = (secret: string) =>
      new FakeStripeGateway().verifyEvent(
        Buffer.from(payload),
        Stripe.webhooks.generateTestHeaderString({ payload, secret }),
      )
    expect(verify('whsec_other')).toBeUndefined()
    expect(verify(fakeWebhookSecret)).toEqual({
      about: { subscription: 'sub_made_up' },
      apiVersion: STRIPE_API_VERSION,
      id: 'evt_made_up',
      type: 'customer.subscription.updated',
    })
  })
})
