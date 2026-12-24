import { pathToFileURL } from 'node:url'

import { loadConfig } from './config.js'
import { openDatabase } from './database.js'
import { Devices } from './devices.js'
import { Entitlements } from './entitlements.js'
import { createStripeGateway, type StripeGateway } from './stripeGateway.js'
import { StripeReconciler } from './stripeReconcile.js'
import { Subscriptions } from './subscriptions.js'

/**
 * The nightly reconcile, now. It is safe beside the server: SQLite has the two write one at a time,
 * and an answer from Stripe is not recorded when the server has recorded one since it was asked for
 * (`Subscriptions.update`). Both may cancel the same subscription, which is no failure.
 */
export async function runReconcileStripe(args: string[], gateway?: StripeGateway): Promise<void> {
  const [email] = args
  if (args.length > 1) throw new Error('Usage: npm run reconcile-stripe -- [email]')
  const { billing, databasePath } = loadConfig()
  const stripe = gateway ?? createStripeGateway(billing)
  if (!billing?.prices || !stripe) {
    throw new Error('Set STRIPE_SECRET_KEY, both prices and STRIPE_WEBHOOK_SECRET to ask Stripe')
  }
  const db = openDatabase(databasePath)
  try {
    const user =
      email === undefined
        ? undefined
        : (db.prepare('SELECT id FROM user WHERE lower(email) = ?').get(email.toLowerCase()) as
            { id: string } | undefined)
    // Not all accounts instead of the one that was meant.
    if (email !== undefined && !user) throw new Error('Account not found')
    const clock = { now: () => new Date() }
    const entitlements = new Entitlements(db, clock)
    const devices = new Devices(db, (id) => entitlements.capabilities(id).devices, clock)
    const subscriptions = new Subscriptions({
      clock,
      db,
      devices,
      entitlements,
      prices: billing.prices,
      stripe,
    })
    const reconciler = new StripeReconciler({ clock, entitlements, stripe, subscriptions })
    const { changed, checked, failed } = await reconciler.run({ accountId: user?.id })
    console.info(`${checked} checked, ${changed} changed, ${failed} failed`)
    if (failed > 0) throw new Error('Not all could be checked. The lines above say why')
  } finally {
    db.close()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await runReconcileStripe(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Unknown error')
    process.exitCode = 1
  }
}
