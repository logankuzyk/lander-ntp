import type { DatabaseSync } from 'node:sqlite'

import { PLAN_IDS, type PlanId } from '@/billing/shared/plans.js'

import { runMigrations } from './database.js'
import type { Devices } from './devices.js'
import { type Entitlements, OtherAccountError, type SubscriptionChange } from './entitlements.js'
import { errorKind } from './errors.js'
import {
  STRIPE_API_VERSION,
  type StripeEvent,
  type StripeGateway,
  SubscriptionError,
  type SubscriptionSnapshot,
} from './stripeGateway.js'

/** As long as Stripe can send an event again. */
const rememberedMs = 30 * 24 * 60 * 60 * 1000

type Dependencies = {
  clock: { now: () => Date }
  db: DatabaseSync
  devices: Devices
  entitlements: Entitlements
  prices: Record<PlanId, string>
  stripe: StripeGateway
}

/**
 * Keeps the entitlements as Stripe has the subscriptions. An event only says which subscription to
 * ask Stripe about, so it does not matter in what order events come.
 */
export class StripeEvents {
  /** What each subscription's next event waits for. */
  private readonly turns = new Map<string, Promise<void>>()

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
    if (event.about === 'unused' || this.isHandled(event)) return 'done'
    try {
      if (event.apiVersion !== STRIPE_API_VERSION) {
        log('error', event, 'The webhook endpoint is of another API version')
      }
      const subscriptionIds = await this.find(event)
      if (subscriptionIds.length === 0) log('info', event, 'Not of a subscription of ours')
      for (const [index, id] of subscriptionIds.entries()) {
        const isLast = index === subscriptionIds.length - 1
        await this.inTurn(id, () => this.update(event, id, isLast))
      }
      return 'done'
    } catch (error) {
      log('error', event, 'Failed', { error: errorKind(error) })
      return 'failed'
    }
  }

  private async find({ about }: StripeEvent): Promise<string[]> {
    if (typeof about === 'string') return []
    if ('subscription' in about) return [about.subscription]
    if ('customer' in about) {
      return this.dependencies.entitlements.subscriptionsOfCustomer(about.customer)
    }
    const id = await this.dependencies.stripe.findSubscription(about.payment)
    return id ? [id] : []
  }

  private has(query: string, id: string): boolean {
    return Boolean(this.dependencies.db.prepare(query).get(id))
  }

  /**
   * One at a time for each subscription. Otherwise what Stripe said first could be recorded last.
   */
  private async inTurn(subscriptionId: string, work: () => Promise<void>): Promise<void> {
    const turn = (this.turns.get(subscriptionId) ?? Promise.resolve()).then(work)
    const settled = turn.catch(() => undefined)
    this.turns.set(subscriptionId, settled)
    try {
      await turn
    } finally {
      if (this.turns.get(subscriptionId) === settled) this.turns.delete(subscriptionId)
    }
  }

  private isHandled({ id }: StripeEvent): boolean {
    return this.has('SELECT 1 FROM stripe_event WHERE id = ?', id)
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

  private toChange(
    snapshot: SubscriptionSnapshot,
    accountId: string,
    at: Date,
  ): SubscriptionChange {
    const { cancelsAt, customerId, periodEnd, refund, status } = snapshot
    const plan = PLAN_IDS.find((id) => this.dependencies.prices[id] === snapshot.priceId)
    if (!plan) throw new SubscriptionError('UNKNOWN_PRICE')
    // A Lapse that has begun keeps its date: unpaid has none at Stripe, and is cancelled later.
    const { endedAt: recorded } = this.dependencies.entitlements.recordedEnd(snapshot.id)
    const ended = snapshot.endedAt ?? at
    return {
      accountId,
      cancelsAt,
      customerId,
      endedAt: status === 'ended' ? (recorded && recorded < ended ? recorded : ended) : null,
      periodEnd,
      plan,
      refundedAt: refund ? (refund.at ?? at) : null,
      status,
      subscriptionId: snapshot.id,
    }
  }

  /** `isLast` is false while the event has more subscriptions to see to. */
  private async update(event: StripeEvent, id: string, isLast: boolean): Promise<void> {
    const { devices, entitlements, stripe } = this.dependencies
    // The same event may have been handled while this one waited.
    if (this.isHandled(event)) return
    let snapshot = await stripe.getSubscription(id)
    const { accountId } = snapshot
    if (!accountId) return log('info', event, 'Not of a subscription of ours')
    const subscription = id
    if (!this.has('SELECT 1 FROM user WHERE id = ?', accountId)) {
      if (!this.has('SELECT 1 FROM deleted_account WHERE user_id = ?', accountId)) {
        return log('error', event, 'The account is neither here nor deleted', { subscription })
      }
      if (snapshot.closed) return
      await stripe.cancelSubscription(id)
      return log('error', event, 'Cancelled, as its account was deleted. Refund it', {
        subscription,
      })
    }

    try {
      const { refundedAt } = entitlements.recordedEnd(id)
      if ((snapshot.refund || refundedAt) && !snapshot.closed) {
        // The refund goes on record first, and the event only once Stripe has cancelled: until then
        // it must come again.
        entitlements.record(this.toChange(snapshot, accountId, event.at))
        const isRenewed = !snapshot.refund
        await stripe.cancelSubscription(id)
        if (isRenewed) {
          log('error', event, 'Cancelled, as it was paid for after a refund. Refund it', {
            subscription,
          })
        }
        snapshot = await stripe.getSubscription(id)
      }
      const changed = entitlements.record(this.toChange(snapshot, accountId, event.at), () => {
        if (isLast) this.remember(event)
      })
      // Changed or not, so that a time this failed is made good by the next event.
      devices.reconcile(accountId)
      const paid = entitlements.paidSubscriptions(accountId)
      if (changed && paid.length > 1) {
        log('error', event, 'An account pays for more than one. Cancel and refund one', {
          subscriptions: paid,
        })
      }
    } catch (error) {
      if (!(error instanceof OtherAccountError)) throw error
      log('error', event, 'The subscription is on record for another account', { subscription })
    }
  }
}

/** Ids, types and our own words alone: an event holds names, addresses and amounts. */
function log(
  level: 'error' | 'info',
  { id, type }: StripeEvent,
  message: string,
  more: { error?: string; subscription?: string; subscriptions?: string[] } = {},
): void {
  console[level](JSON.stringify({ event: id, level, message, source: 'stripe', type, ...more }))
}
