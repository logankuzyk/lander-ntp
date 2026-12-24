import { pathToFileURL } from 'node:url'

import { PLAN_IDS, PLANS } from '@/billing/shared/plans.js'

import { loadConfig } from './config.js'
import { createStripeGateway, STRIPE_API_VERSION, type StripeGateway } from './stripeGateway.js'

/** What `PLANS` promises, as Stripe says it. */
const expected = {
  monthly: { amount: 300, currency: 'usd', interval: 'month' },
  yearly: { amount: 2400, currency: 'usd', interval: 'year' },
} as const

/** Prints the prices as Stripe has them, for the owner to check before selling. Never the key. */
export async function runBillingCheck(gateway?: StripeGateway): Promise<void> {
  const { billing } = loadConfig()
  const stripe = gateway ?? createStripeGateway(billing)
  if (!billing?.prices || !stripe) {
    throw new Error(
      'Set STRIPE_SECRET_KEY, STRIPE_PRICE_MONTHLY and STRIPE_PRICE_YEARLY to check them',
    )
  }
  console.info(`Mode: ${billing.fakeStripe ? 'fake, with no key' : billing.stripeMode}`)
  console.info(`API version: ${STRIPE_API_VERSION}`)
  for (const plan of PLAN_IDS) {
    const price = await stripe.getPrice(billing.prices[plan])
    console.info(
      `${plan}: ${price.currency} ${price.amount ?? 'no fixed amount'} (in its smallest unit), ` +
        `every ${price.intervalCount ?? 'no'} ${price.interval ?? 'interval'}, ` +
        `tax ${price.taxBehavior ?? 'unspecified'}, product "${price.productName ?? ''}", ` +
        `tax code ${price.taxCode || 'none'}`,
    )
    const { amount, currency, interval } = expected[plan]
    if (
      price.amount !== amount ||
      price.currency !== currency ||
      price.interval !== interval ||
      price.intervalCount !== 1
    ) {
      console.warn(`Warning: ${plan} is not ${PLANS[plan].price}, which is what the page says`)
    }
    if (!price.taxCode) console.warn(`Warning: ${plan} is of a product with no tax code`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await runBillingCheck()
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Unknown error')
    process.exitCode = 1
  }
}
