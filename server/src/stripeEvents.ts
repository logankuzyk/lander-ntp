import type { DatabaseSync } from 'node:sqlite'

import { runMigrations } from './database.js'
import type { Entitlements } from './entitlements.js'
import { errorKind } from './errors.js'
import { STRIPE_API_VERSION, type StripeEvent, type StripeGateway } from './stripeGateway.js'
import { log, type Subscriptions } from './subscriptions.js'
import { Turns } from './turns.js'

/** As long as Stripe can send an event again. */
const rememberedMs = 30 * 24 * 60 * 60 * 1000

type Dependencies = {
  clock: { now: () => Date }
  db: DatabaseSync
  entitlements: Entitlements
  stripe: StripeGateway
  subscriptions: Subscriptions
}

/**
 * Keeps the entitlements as Stripe has the subscriptions. An event only says which subscription to
 * ask Stripe about, so it does not matter in what order events come.
 */
export class StripeEvents {
  /** One at a time for each event, which can come twice at once. */
  private readonly turns = new Turns()

  constructor(private readonly dependencies: Dependencies) {
    // It holds nothing of the account, so it stays when an account is deleted.
    runMigrations(dependencies.db, [
      {
        id: 3,
        up: (database) => {
          database.exec(`
            CREATE TABLE stripe_event (
              id TEXT PRIMARY KEY,
              handled_at TEXT NOT NULL
            )
          `)
        },
      },
    ])
  }

  /** After `failed`, the same event must come again. */
  async handle(
    rawBody: Uint8Array,
    signature: string | undefined,
  ): Promise<'bad_signature' | 'done' | 'failed'> {
    const event = this.dependencies.stripe.verifyEvent(rawBody, signature)
    if (!event) return 'bad_signature'
    if (event.about === 'unused') return 'done'
    try {
      await this.turns.take(event.id, () => this.see(event))
      return 'done'
    } catch (error) {
      log('error', event, 'Failed', { error: errorKind(error) })
      return 'failed'
    }
  }

  /** The subscriptions an event is about, or undefined when it is a dispute that was not lost. */
  private async find({
    about,
  }: StripeEvent): Promise<{ ids: string[]; isDisputeLost: boolean } | undefined> {
    const { entitlements, stripe } = this.dependencies
    const found = (...ids: string[]) => ({ ids, isDisputeLost: false })
    if (typeof about === 'string') return found()
    if ('subscription' in about) return found(about.subscription)
    if ('customer' in about) return found(...entitlements.subscriptionsOfCustomer(about.customer))
    const dispute = 'dispute' in about ? await stripe.getDispute(about.dispute) : undefined
    if (dispute && !dispute.lost) return undefined
    const paymentId = 'payment' in about ? about.payment : dispute?.paymentId
    const id = paymentId && (await stripe.findSubscription(paymentId))
    return { ids: id ? [id] : [], isDisputeLost: Boolean(dispute) }
  }

  private isHandled({ id }: StripeEvent): boolean {
    const { db } = this.dependencies
    return Boolean(db.prepare('SELECT 1 FROM stripe_event WHERE id = ?').get(id))
  }

  private remember({ id }: StripeEvent): void {
    const { clock, db } = this.dependencies
    const now = clock.now()
    db.prepare('DELETE FROM stripe_event WHERE handled_at < ?').run(
      new Date(now.getTime() - rememberedMs).toISOString(),
    )
    db.prepare(
      'INSERT INTO stripe_event (id, handled_at) VALUES (?, ?) ON CONFLICT(id) DO NOTHING',
    ).run(id, now.toISOString())
  }

  /** All of it can safely be done again, so the event is remembered last. */
  private async see(event: StripeEvent): Promise<void> {
    if (this.isHandled(event)) return
    if (event.apiVersion !== STRIPE_API_VERSION) {
      log('error', event, 'The webhook endpoint is of another API version')
    }
    const found = await this.find(event)
    if (!found) return this.remember(event)
    if (found.ids.length === 0) return log('info', event, 'Not of a subscription of ours')
    let isRecorded = true
    for (const id of found.ids) {
      const { isDisputeLost } = found
      const updated = await this.dependencies.subscriptions.update(id, event, { isDisputeLost })
      isRecorded = updated.isRecorded && isRecorded
    }
    if (isRecorded) this.remember(event)
  }
}
