import Stripe from 'stripe'

import { type BillingConfig, fakePrices, fakeWebhookSecret } from './config.js'
import type { SubscriptionChange } from './entitlements.js'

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

/** What an event is about. Only its ids are taken from it, as what else it holds can be old. */
export type StripeEvent = {
  /** `nothing` is an event of a type that is used, but of no subscription. */
  about:
    | 'nothing'
    | 'unused'
    | { customer: string }
    | { dispute: string }
    | { payment: string }
    | { subscription: string }
  /** The version of the API it was written in, which is the endpoint's. */
  apiVersion: string | null
  id: string
  type: string
}

/** A subscription as Stripe has it now. */
export type SubscriptionSnapshot = {
  /** What the subscription says of whose it is, or null when it is not one of ours. */
  accountId: string | null
  cancelsAt: Date | null
  /** Whether nothing can be charged or paid any more, so that there is nothing left to cancel. */
  closed: boolean
  customerId: string
  endedAt: Date | null
  id: string
  periodEnd: Date
  priceId: string
  /**
   * Whether the payment for the period now paid for was given back, all of it or by a dispute that
   * was lost. Stripe has a time for the first alone.
   */
  refund: { at: Date | null } | null
  status: SubscriptionChange['status']
}

export type SubscriptionPage = {
  next: string | undefined
  subscriptions: Pick<SubscriptionSnapshot, 'accountId' | 'id'>[]
}

export type StripeDispute = {
  lost: boolean
  /** The id of the disputed PaymentIntent. */
  paymentId: string | undefined
}

/** What this server asks of Stripe. Each call fails with a `StripeFailure`. */
export type StripeGateway = {
  /** At once, and with nothing more to pay. One that is cancelled already is no failure. */
  cancelSubscription: (id: string) => Promise<void>
  /** The same key gives the same session again. */
  createCheckoutSession: (
    params: CheckoutParams,
    idempotencyKey: string,
  ) => Promise<{ url: string }>
  /** The customer's own pages at Stripe, which lead back to `returnUrl`. */
  createPortalSession: (customerId: string, returnUrl: string) => Promise<{ url: string }>
  /** The subscription that a payment, by the id of its PaymentIntent, was for. */
  findSubscription: (paymentId: string) => Promise<string | undefined>
  getDispute: (id: string) => Promise<StripeDispute>
  getPrice: (id: string) => Promise<StripePrice>
  /** Fails with a `SubscriptionError` when Stripe has something that this server does not know. */
  getSubscription: (id: string) => Promise<SubscriptionSnapshot>
  /** The payments, by the ids of their PaymentIntents, of the disputes opened since a time and lost. */
  listLostPayments: (since: Date) => Promise<string[]>
  /**
   * Those made since a time, whatever their status, newest first and a page at a time: `next` is the
   * `after` of the page behind it.
   */
  listSubscriptions: (since: Date, after?: string) => Promise<SubscriptionPage>
  /** Undefined when Stripe did not sign these very bytes, or did so over five minutes ago. */
  verifyEvent: (rawBody: Uint8Array, signature: string | undefined) => StripeEvent | undefined
}

/** What Stripe has is not what this server was made or set up for. */
export class SubscriptionError extends Error {
  override readonly name = 'SubscriptionError'

  constructor(readonly code: 'NO_PRICE' | 'UNKNOWN_PRICE' | 'UNKNOWN_STATUS') {
    super('Stripe has a subscription that this server cannot read')
  }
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
  if (!billing?.secretKey) return undefined
  return createStripeAdapter(billing.secretKey, { webhookSecret: billing.webhookSecret })
}

export function createStripeAdapter(
  secretKey: string,
  options: { fetch?: typeof globalThis.fetch; timeoutMs?: number; webhookSecret?: string } = {},
): StripeGateway {
  const stripe = new Stripe(secretKey, {
    apiVersion: STRIPE_API_VERSION,
    httpClient: Stripe.createFetchHttpClient(withoutNotices(options.fetch ?? globalThis.fetch)),
    maxNetworkRetries: retries,
    telemetry: false,
    timeout: options.timeoutMs ?? timeoutMs,
  })

  const chargesOf = async (invoiceId: string): Promise<Stripe.Charge[]> => {
    const data = await askAll(() =>
      stripe.invoicePayments.list({
        expand: ['data.payment.payment_intent.latest_charge'],
        invoice: invoiceId,
        limit: 100,
      }),
    )
    const charges = data.map(({ payment }) => {
      const intent = payment.payment_intent
      return typeof intent === 'object' ? intent.latest_charge : payment.charge
    })
    return Promise.all(
      charges
        .filter((charge) => charge !== null && charge !== undefined)
        .map((charge) =>
          typeof charge === 'string' ? ask(() => stripe.charges.retrieve(charge)) : charge,
        ),
    )
  }

  const readRefund = async (subscriptionId: string): Promise<SubscriptionSnapshot['refund']> => {
    const invoices = await askAll(() =>
      // A year or two of invoices that credit paid can come after the one that money did.
      stripe.invoices.list({ limit: 100, status: 'paid', subscription: subscriptionId }),
    )
    const paidFor = latestPeriod(invoices)
    for (const charge of paidFor ? await chargesOf(paidFor.id) : []) {
      if (charge.amount_captured > 0 && charge.amount_refunded >= charge.amount_captured) {
        const data = await askAll(() => stripe.refunds.list({ charge: charge.id, limit: 100 }))
        const times = data.map(({ created }) => created)
        return { at: times.length > 0 ? toDate(Math.max(...times)) : null }
      }
      if (charge.disputed) {
        const data = await askAll(() => stripe.disputes.list({ charge: charge.id, limit: 100 }))
        if (data.some(({ status }) => isLost(status))) return { at: null }
      }
    }
    return null
  }

  return {
    cancelSubscription: async (id) => {
      try {
        await ask(() => stripe.subscriptions.cancel(id))
      } catch (error) {
        // Stripe refuses one that is cancelled, as when its answer to the first try was lost.
        const { status } = await ask(() => stripe.subscriptions.retrieve(id))
        if (!closedStatuses.includes(status)) throw error
      }
    },
    createCheckoutSession: async (params, idempotencyKey) => {
      const { url } = await ask(() => stripe.checkout.sessions.create(params, { idempotencyKey }))
      if (!url) throw new StripeFailure()
      return { url }
    },
    createPortalSession: async (customer, return_url) => {
      const { url } = await ask(() =>
        stripe.billingPortal.sessions.create({ customer, return_url }),
      )
      return { url }
    },
    findSubscription: async (paymentId) => {
      const data = await askAll(() =>
        stripe.invoicePayments.list({
          expand: ['data.invoice'],
          limit: 100,
          payment: { payment_intent: paymentId, type: 'payment_intent' },
        }),
      )
      for (const { invoice } of data) {
        const id =
          typeof invoice === 'string' || invoice.deleted ? undefined : subscriptionOf(invoice)
        if (id) return id
      }
      return undefined
    },
    getDispute: async (id) => {
      const { payment_intent, status } = await ask(() => stripe.disputes.retrieve(id))
      return { lost: isLost(status), paymentId: payment_intent ? idOf(payment_intent) : undefined }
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
    getSubscription: async (id) => {
      const subscription = await ask(() => stripe.subscriptions.retrieve(id))
      return readSubscription(subscription, await readRefund(id))
    },
    listLostPayments: async (since) => {
      const data = await askAll(() =>
        stripe.disputes.list({
          created: { gte: Math.floor(since.getTime() / 1000) },
          limit: 100,
        }),
      )
      return data.flatMap(({ payment_intent, status }) =>
        isLost(status) && payment_intent ? [idOf(payment_intent)] : [],
      )
    },
    listSubscriptions: async (since, after) => {
      const { data, has_more } = await ask(() =>
        stripe.subscriptions.list({
          created: { gte: Math.floor(since.getTime() / 1000) },
          limit: 100,
          ...(after ? { starting_after: after } : {}),
          status: 'all',
        }),
      )
      return {
        next: has_more ? data.at(-1)?.id : undefined,
        subscriptions: data.map((one) => ({ accountId: accountOf(one), id: one.id })),
      }
    },
    verifyEvent: (rawBody, signature) => readEvent(rawBody, signature, options.webhookSecret),
  }
}

const toDate = (seconds: number) => new Date(seconds * 1000)
const idOf = (value: { id: string } | string) => (typeof value === 'string' ? value : value.id)

const accountOf = ({ metadata }: Stripe.Subscription) => metadata.accountId || null

const isLost = (status: string) => status === 'lost'

const closedStatuses: string[] = ['canceled', 'incomplete_expired']

/** Stripe's statuses in our own words. */
const statuses: Partial<Record<string, SubscriptionSnapshot['status']>> = {
  active: 'active',
  canceled: 'ended',
  incomplete: 'incomplete',
  incomplete_expired: 'ended',
  past_due: 'past_due',
  paused: 'ended',
  trialing: 'active',
  unpaid: 'ended',
}

function readSubscription(
  subscription: Stripe.Subscription,
  refund: SubscriptionSnapshot['refund'],
): SubscriptionSnapshot {
  const status = statuses[subscription.status]
  if (!status) throw new SubscriptionError('UNKNOWN_STATUS')
  const [item] = subscription.items.data
  if (!item) throw new SubscriptionError('NO_PRICE')
  const periodEnd = toDate(item.current_period_end)
  const { cancel_at, cancel_at_period_end, ended_at } = subscription
  return {
    accountId: accountOf(subscription),
    cancelsAt: cancel_at !== null ? toDate(cancel_at) : cancel_at_period_end ? periodEnd : null,
    closed: closedStatuses.includes(subscription.status),
    customerId: idOf(subscription.customer),
    endedAt: ended_at === null ? null : toDate(ended_at),
    id: subscription.id,
    periodEnd,
    priceId: item.price.id,
    refund,
    status,
  }
}

function subscriptionOf(invoice: Stripe.Invoice): string | undefined {
  const subscription = invoice.parent?.subscription_details?.subscription
  return subscription && idOf(subscription)
}

/**
 * The invoice for the period that began last, of those that money was paid for: credit from a plan
 * that was changed pays for others. A proration is left out, as it is for what is left of such a
 * plan, which can end after the period now paid for.
 */
function latestPeriod(invoices: Stripe.Invoice[]): Stripe.Invoice | undefined {
  const start = ({ lines }: Stripe.Invoice) =>
    Math.max(
      ...lines.data
        .filter(
          ({ parent }) =>
            parent?.subscription_item_details && !parent.subscription_item_details.proration,
        )
        .map(({ period }) => period.start),
    )
  return invoices
    .filter((invoice) => invoice.amount_paid > 0 && Number.isFinite(start(invoice)))
    .sort((left, right) => start(right) - start(left))[0]
}

function readEvent(
  rawBody: Uint8Array,
  signature: string | undefined,
  secret: string | undefined,
): StripeEvent | undefined {
  if (!signature || !secret) return undefined
  let event: Stripe.Event
  try {
    event = Stripe.webhooks.constructEvent(rawBody, signature, secret)
  } catch {
    return undefined
  }
  return {
    about: readAbout(event),
    apiVersion: event.api_version,
    id: event.id,
    type: event.type,
  }
}

function readAbout(event: Stripe.Event): StripeEvent['about'] {
  switch (event.type) {
    case 'charge.dispute.closed':
      return { dispute: event.data.object.id }
    case 'charge.refunded': {
      const { payment_intent } = event.data.object
      return payment_intent ? { payment: idOf(payment_intent) } : 'nothing'
    }
    case 'checkout.session.completed': {
      const { subscription } = event.data.object
      return subscription ? { subscription: idOf(subscription) } : 'nothing'
    }
    case 'customer.deleted':
      return { customer: event.data.object.id }
    case 'customer.subscription.created':
    case 'customer.subscription.deleted':
    case 'customer.subscription.updated':
      return { subscription: event.data.object.id }
    case 'invoice.paid':
    case 'invoice.payment_failed': {
      const subscription = subscriptionOf(event.data.object)
      return subscription ? { subscription } : 'nothing'
    }
    default:
      return 'unused'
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

/** Every page: what is left out of a list would look as if it were not there. */
function askAll<T extends { id: string }>(request: () => Stripe.ApiListPromise<T>): Promise<T[]> {
  return ask(() => request().autoPagingToArray({ limit: 10_000 }))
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
  /** When a subscription or a dispute was made, where it is not just now. */
  readonly created = new Map<string, Date>()
  readonly disputes = new Map<string, StripeDispute>()
  pageSize = 100
  /** The subscription each payment was for. */
  readonly payments = new Map<string, string>()
  readonly portals: { customerId: string; returnUrl: string }[] = []
  readonly prices = new Map<string, StripePrice>([
    [fakePrices.monthly, fakePrice],
    [fakePrices.yearly, { ...fakePrice, amount: 2400, interval: 'year' }],
  ])
  readonly sessions: { idempotencyKey: string; params: CheckoutParams }[] = []
  readonly subscriptions = new Map<string, SubscriptionSnapshot>()
  private readonly urls = new Map<string, string>()

  async cancelSubscription(id: string) {
    const subscription = await this.getSubscription(id)
    if (subscription.closed) return
    this.subscriptions.set(id, {
      ...subscription,
      closed: true,
      endedAt: new Date(),
      status: 'ended',
    })
  }

  async createCheckoutSession(params: CheckoutParams, idempotencyKey: string) {
    this.sessions.push({ idempotencyKey, params })
    const url =
      this.urls.get(idempotencyKey) ?? `https://checkout.stripe.invalid/${this.urls.size + 1}`
    this.urls.set(idempotencyKey, url)
    return { url }
  }

  async createPortalSession(customerId: string, returnUrl: string) {
    this.portals.push({ customerId, returnUrl })
    return { url: `https://billing.stripe.invalid/${customerId}` }
  }

  async findSubscription(paymentId: string) {
    return this.payments.get(paymentId)
  }

  async getDispute(id: string) {
    const dispute = this.disputes.get(id)
    if (!dispute) throw new StripeFailure(404)
    return dispute
  }

  async getPrice(id: string) {
    const price = this.prices.get(id)
    if (!price) throw new StripeFailure(404)
    return price
  }

  async getSubscription(id: string) {
    const subscription = this.subscriptions.get(id)
    if (!subscription) throw new StripeFailure(404)
    return subscription
  }

  async listLostPayments(since: Date) {
    return [...this.disputes].flatMap(([id, { lost, paymentId }]) => {
      const created = this.created.get(id)
      return lost && paymentId && (!created || created >= since) ? [paymentId] : []
    })
  }

  async listSubscriptions(since: Date, after?: string) {
    const listed = [...this.subscriptions.values()].filter(({ id }) => {
      const created = this.created.get(id)
      return !created || created >= since
    })
    const start = listed.findIndex(({ id }) => id === after) + 1
    const page = listed.slice(start, start + this.pageSize)
    return {
      next: start + this.pageSize < listed.length ? page.at(-1)?.id : undefined,
      subscriptions: page.map(({ accountId, id }) => ({ accountId, id })),
    }
  }

  /** Signed as Stripe signs, with the made-up secret of the fake. */
  verifyEvent(rawBody: Uint8Array, signature: string | undefined) {
    return readEvent(rawBody, signature, fakeWebhookSecret)
  }
}
