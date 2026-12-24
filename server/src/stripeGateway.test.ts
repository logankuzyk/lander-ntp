import { readFileSync } from 'node:fs'
import { inspect } from 'node:util'
import Stripe from 'stripe'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { BillingConfig } from './config.js'
import { errorKind } from './errors.js'
import {
  type CheckoutParams,
  createStripeAdapter,
  createStripeGateway,
  FakeStripeGateway,
  STRIPE_API_VERSION,
  StripeFailure,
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
    // Once each, and at most one more try.
    expect(fetch.mock.calls.length).toBeLessThanOrEqual(4)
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
