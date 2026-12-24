import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { runBillingCheck } from './billingCheck.js'
import { FakeStripeGateway, STRIPE_API_VERSION, StripeFailure } from './stripeGateway.js'

// Made up, and shaped like no real key.
const KEY = 'sk_test_made_up'
let stripe: FakeStripeGateway
let monthly: Awaited<ReturnType<FakeStripeGateway['getPrice']>>
let yearly: typeof monthly

/** Runs the command, and gives what it printed. */
async function run() {
  const lines: Record<'info' | 'warn', string[]> = { info: [], warn: [] }
  for (const method of ['info', 'warn'] as const) {
    vi.spyOn(console, method).mockImplementation((line) => lines[method].push(String(line)))
  }
  await runBillingCheck(stripe)
  return { info: lines.info.join('\n'), warnings: lines.warn }
}

beforeEach(async () => {
  stripe = new FakeStripeGateway()
  monthly = await stripe.getPrice('price_fake_monthly')
  yearly = await stripe.getPrice('price_fake_yearly')
  stripe.prices.set('price_made_up_monthly', monthly)
  stripe.prices.set('price_made_up_yearly', yearly)
  vi.stubEnv('AUTH_SECRET', 'a'.repeat(32))
  vi.stubEnv('STRIPE_MODE', 'test')
  vi.stubEnv('STRIPE_PRICE_MONTHLY', 'price_made_up_monthly')
  vi.stubEnv('STRIPE_PRICE_YEARLY', 'price_made_up_yearly')
  vi.stubEnv('STRIPE_SECRET_KEY', KEY)
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_made_up')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('billing-check', () => {
  it('prints both prices, the mode and the API version, and never the key', async () => {
    const { info, warnings } = await run()
    expect(warnings).toEqual([])
    expect(info).toContain('Mode: test')
    expect(info).toContain(`API version: ${STRIPE_API_VERSION}`)
    expect(info).toMatch(
      /monthly: usd 300 .*every 1 month, tax exclusive, product "Lander Plus", tax code txcd_/,
    )
    expect(info).toMatch(/yearly: usd 2400 .*every 1 year/)
    expect(info).not.toContain(KEY)
  })

  it.each([
    ['amount', { amount: 400 }],
    ['currency', { currency: 'cad' }],
    ['interval', { interval: 'year' }],
    ['interval count', { intervalCount: 3 }],
  ])('warns of a wrong %s', async (_name, over) => {
    stripe.prices.set('price_made_up_monthly', { ...monthly, ...over })
    expect((await run()).warnings).toEqual([
      expect.stringMatching(/^Warning: monthly .*US\$3 a month/),
    ])
  })

  it('warns when the prices are the wrong way round', async () => {
    stripe.prices.set('price_made_up_monthly', yearly)
    stripe.prices.set('price_made_up_yearly', monthly)
    expect((await run()).warnings).toEqual([
      expect.stringMatching(/monthly .*US\$3 a month/),
      expect.stringMatching(/yearly .*US\$24 a year/),
    ])
  })

  it.each([null, ''])('warns when the product has no tax code (%j)', async (taxCode) => {
    stripe.prices.set('price_made_up_yearly', { ...yearly, taxCode })
    expect((await run()).warnings).toEqual([expect.stringMatching(/yearly .*no tax code/)])
  })

  it('fails when there is no such price, or Stripe is not set up', async () => {
    stripe.prices.delete('price_made_up_yearly')
    await expect(run()).rejects.toThrow(StripeFailure)
    vi.stubEnv('STRIPE_SECRET_KEY', '')
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', '')
    vi.stubEnv('STRIPE_PRICE_MONTHLY', '')
    vi.stubEnv('STRIPE_PRICE_YEARLY', '')
    await expect(run()).rejects.toThrow(/STRIPE_SECRET_KEY/)
  })
})
