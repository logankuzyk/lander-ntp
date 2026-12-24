import Stripe from 'stripe'

import { type BillingConfig, fakePrices } from './config.js'

/**
 * The version of Stripe's API, which decides the shape of what it sends. The webhook endpoint in
 * Stripe's dashboard must have the same one. The SDK's types are for this version alone, so an
 * update of the SDK does not compile until this follows.
 */
export const STRIPE_API_VERSION = '2026-12-16.endive'

// Someone waits for the answer, so this is much less than the SDK's own 80 seconds.
const timeoutMs = 10_000
const retries = 1

export type CheckoutParams = Stripe.Checkout.SessionCreateParams

export type StripePrice = {
  /** In the smallest unit of the currency. Null when the price has no one amount. */
  amount: number | null
  currency: string
  interval: string | null
  intervalCount: number | null
  productName: string | null
  taxBehavior: string | null
  taxCode: string | null
}

/** What this server asks of Stripe. Each call fails with a `StripeFailure`. */
export type StripeGateway = {
  /** The same key gives the same session again. */
  createCheckoutSession: (
    params: CheckoutParams,
    idempotencyKey: string,
  ) => Promise<{ url: string }>
  getPrice: (id: string) => Promise<StripePrice>
}

/**
 * Stripe did not do what was asked. It says only how: Stripe's own message and error can hold the
 * key, an address or what was sent, so neither is kept, not even as the cause.
 */
export class StripeFailure extends Error {
  readonly code: string
  override readonly name = 'StripeFailure'

  constructor(status?: number) {
    super(status ? `Stripe answered ${status}` : 'Stripe gave no answer')
    this.code = status ? `HTTP_${status}` : 'NO_ANSWER'
  }
}

/** The gateway these settings ask for, or none when Stripe is not configured. */
export function createStripeGateway(billing: BillingConfig | undefined): StripeGateway | undefined {
  if (billing?.fakeStripe) return new FakeStripeGateway()
  return billing?.secretKey ? createStripeAdapter(billing.secretKey) : undefined
}

export function createStripeAdapter(
  secretKey: string,
  options: { fetch?: typeof globalThis.fetch; timeoutMs?: number } = {},
): StripeGateway {
  const stripe = new Stripe(secretKey, {
    apiVersion: STRIPE_API_VERSION,
    httpClient: Stripe.createFetchHttpClient(withoutNotices(options.fetch ?? globalThis.fetch)),
    maxNetworkRetries: retries,
    telemetry: false,
    timeout: options.timeoutMs ?? timeoutMs,
  })
  return {
    createCheckoutSession: async (params, idempotencyKey) => {
      const { url } = await ask(() => stripe.checkout.sessions.create(params, { idempotencyKey }))
      if (!url) throw new StripeFailure()
      return { url }
    },
    getPrice: async (id) => {
      const price = await ask(() => stripe.prices.retrieve(id, { expand: ['product'] }))
      const product =
        typeof price.product === 'string' || price.product.deleted ? undefined : price.product
      const taxCode = product?.tax_code ?? null
      return {
        amount: price.unit_amount,
        currency: price.currency,
        interval: price.recurring?.interval ?? null,
        intervalCount: price.recurring?.interval_count ?? null,
        productName: product?.name ?? null,
        taxBehavior: price.tax_behavior,
        taxCode: typeof taxCode === 'string' ? taxCode : (taxCode?.id ?? null),
      }
    },
  }
}

/** The SDK prints what Stripe puts in this header, and nothing Stripe writes belongs in our log. */
function withoutNotices(fetch: typeof globalThis.fetch): typeof globalThis.fetch {
  return async (input, init) => {
    const response = await fetch(input, init)
    const headers = new Headers(response.headers)
    headers.delete('stripe-notice')
    return new Response(response.body, { headers, status: response.status })
  }
}

async function ask<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request()
  } catch (error) {
    throw new StripeFailure(
      error instanceof Stripe.errors.StripeError ? error.statusCode : undefined,
    )
  }
}

const fakePrice: StripePrice = {
  amount: 300,
  currency: 'usd',
  interval: 'month',
  intervalCount: 1,
  productName: 'Lander Plus',
  taxBehavior: 'exclusive',
  taxCode: 'txcd_fake',
}

/** A Stripe in memory, for tests and development, that keeps what it was given. */
export class FakeStripeGateway implements StripeGateway {
  readonly prices = new Map<string, StripePrice>([
    [fakePrices.monthly, fakePrice],
    [fakePrices.yearly, { ...fakePrice, amount: 2400, interval: 'year' }],
  ])
  readonly sessions: { idempotencyKey: string; params: CheckoutParams }[] = []
  private readonly urls = new Map<string, string>()

  async createCheckoutSession(params: CheckoutParams, idempotencyKey: string) {
    this.sessions.push({ idempotencyKey, params })
    const url =
      this.urls.get(idempotencyKey) ?? `https://checkout.stripe.invalid/${this.urls.size + 1}`
    this.urls.set(idempotencyKey, url)
    return { url }
  }

  async getPrice(id: string) {
    const price = this.prices.get(id)
    if (!price) throw new StripeFailure(404)
    return price
  }
}
