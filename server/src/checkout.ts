import { PLAN_IDS, type PlanId } from '@/billing/shared/plans.js'

import type { BillingConfig } from './config.js'
import { errorKind } from './errors.js'
import type { CheckoutParams, StripeGateway } from './stripeGateway.js'

const windowMs = 60 * 60 * 1000
const sessionLimit = 10
const sameSessionMs = 5 * 60 * 1000
/** Stripe takes no less than 30 minutes. The one more is for a clock that differs from Stripe's. */
const openForMs = 31 * 60 * 1000

type Dependencies = {
  billing?: BillingConfig
  clock: { now: () => Date }
  serverUrl: string
  stripe?: StripeGateway
}

type Buyer = { accountId: string; email: string; plan: PlanId }

/** The plan a request asks for, or undefined when it names none that is sold. */
export function readPlan(body: unknown): PlanId | undefined {
  if (typeof body !== 'object' || body === null || !('plan' in body)) return undefined
  return PLAN_IDS.find((plan) => plan === body.plan)
}

/** Starts Checkout Sessions, a few an hour for each account. */
export class Checkouts {
  private readonly startedAt = new Map<string, number[]>()

  constructor(private readonly dependencies: Dependencies) {}

  async start(buyer: Buyer): Promise<'billing_unavailable' | 'rate_limited' | { url: string }> {
    const { billing, clock, serverUrl, stripe } = this.dependencies
    const now = clock.now().getTime()
    if (!this.take(buyer.accountId, now)) return 'rate_limited'
    if (!billing?.prices || !stripe) return 'billing_unavailable'
    const params = sessionParams(
      buyer,
      billing.prices[buyer.plan],
      billing.checkoutTaxMode,
      serverUrl,
      now,
    )
    try {
      return await stripe.createCheckoutSession(params, idempotencyKey(buyer, now))
    } catch (error) {
      console.error(JSON.stringify({ error: errorKind(error), level: 'error', source: 'stripe' }))
      return 'billing_unavailable'
    }
  }

  /** Counts a try before it is made, a failed one too, so that many at once cannot pass the limit. */
  private take(accountId: string, now: number): boolean {
    for (const [id, times] of this.startedAt) {
      const recent = times.filter((time) => now - time < windowMs)
      if (recent.length === 0) this.startedAt.delete(id)
      else this.startedAt.set(id, recent)
    }
    const times = this.startedAt.get(accountId) ?? []
    if (times.length >= sessionLimit) return false
    this.startedAt.set(accountId, [...times, now])
    return true
  }
}

const sameSessionWindow = (now: number) => Math.floor(now / sameSessionMs)

/**
 * A second click, or a second tab, mostly gets the session that the first one started: not for the
 * other plan, nor when a window ends between the two. Such an account can pay twice.
 */
const idempotencyKey = ({ accountId, plan }: Buyer, now: number) =>
  `checkout:${accountId}:${plan}:${sameSessionWindow(now)}`

/**
 * When the page at Stripe closes, in seconds. Left alone it could be paid on for a day, by when the
 * account may have paid elsewhere or be gone. It goes by the window and not by the time, as Stripe
 * refuses a key it knows with anything else changed.
 */
const expiresAt = (now: number) => ((sameSessionWindow(now) + 1) * sameSessionMs + openForMs) / 1000

/**
 * Managed Payments refuses a session that has any of many other fields, so check Stripe's list
 * before adding one: https://docs.stripe.com/payments/managed-payments/update-checkout
 */
function sessionParams(
  { accountId, email }: Buyer,
  price: string,
  taxMode: BillingConfig['checkoutTaxMode'],
  serverUrl: string,
  now: number,
): CheckoutParams {
  return {
    cancel_url: `${serverUrl}/pricing`,
    client_reference_id: accountId,
    customer_email: email,
    expires_at: expiresAt(now),
    line_items: [{ price, quantity: 1 }],
    mode: 'subscription',
    subscription_data: { metadata: { accountId } },
    success_url: `${serverUrl}/thanks`,
    ...(taxMode === 'stripe_tax'
      ? { automatic_tax: { enabled: true } }
      : { managed_payments: { enabled: true } }),
  }
}
