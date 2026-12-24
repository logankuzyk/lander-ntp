import type { Entitlements } from './entitlements.js'
import { errorKind } from './errors.js'
import { HourlyLimit } from './hourlyLimit.js'
import type { StripeGateway } from './stripeGateway.js'

type Dependencies = {
  clock: { now: () => Date }
  entitlements: Entitlements
  serverUrl: string
  /** Left out when Stripe is not configured. */
  stripe?: StripeGateway
}

/** Opens Stripe's own page where a person cancels, changes their card or sees their invoices. */
export class Portal {
  private readonly limit = new HourlyLimit(30)

  constructor(private readonly dependencies: Dependencies) {}

  /** It does not ask whether selling is on: whoever has paid can always manage that. */
  async open(
    accountId: string,
  ): Promise<'billing_unavailable' | 'no_billing_profile' | 'rate_limited' | { url: string }> {
    const { clock, entitlements, serverUrl, stripe } = this.dependencies
    const customerId = entitlements.customerOf(accountId)
    if (!customerId) return 'no_billing_profile'
    if (!this.limit.take(accountId, clock.now().getTime())) return 'rate_limited'
    if (!stripe) return 'billing_unavailable'
    try {
      return await stripe.createPortalSession(customerId, `${serverUrl}/thanks`)
    } catch (error) {
      console.error(JSON.stringify({ error: errorKind(error), level: 'error', source: 'stripe' }))
      return 'billing_unavailable'
    }
  }
}
