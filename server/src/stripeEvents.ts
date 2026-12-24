import type { DatabaseSync } from 'node:sqlite'

import { PLAN_IDS, type PlanId } from '@/billing/shared/plans.js'

import { runMigrations } from './database.js'
import type { Devices } from './devices.js'
import type { Entitlements, SubscriptionChange } from './entitlements.js'
import { errorKind } from './errors.js'
import {
  STRIPE_API_VERSION,
  type StripeEvent,
  type StripeGateway,
  SubscriptionError,
  type SubscriptionSnapshot,
} from './stripeGateway.js'
import { Turns } from './turns.js'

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
  /**
   * One at a time for each subscription, as otherwise what Stripe said first could be recorded last,
   * and for each event, which can come twice at once.
   */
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

  private has(query: string, id: string): boolean {
    return Boolean(this.dependencies.db.prepare(query).get(id))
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
      const update = () => this.update(event, id, found.isDisputeLost)
      isRecorded = (await this.turns.take(id, update)) && isRecorded
    }
    if (isRecorded) this.remember(event)
  }

  private toChange(
    { cancelsAt, customerId, endedAt, id, periodEnd, refund, status }: SubscriptionSnapshot,
    accountId: string,
    plan: PlanId,
    isRefunded: boolean,
  ): SubscriptionChange {
    // Where Stripe gives no time it is now, as the snapshot is, and not when the event was.
    const now = this.dependencies.clock.now()
    // A Lapse that has begun keeps its date: unpaid has none at Stripe, and is cancelled later.
    const recorded = this.dependencies.entitlements.recorded(id)?.endedAt
    const ended = endedAt ?? now
    return {
      accountId,
      cancelsAt,
      customerId,
      endedAt: status === 'ended' ? (recorded && recorded < ended ? recorded : ended) : null,
      periodEnd,
      plan,
      refundedAt: isRefunded ? (refund?.at ?? now) : null,
      status,
      subscriptionId: id,
    }
  }

  /** Records what Stripe has now, and returns whether there was anything to record it for. */
  private async update(event: StripeEvent, id: string, isDisputeLost: boolean): Promise<boolean> {
    const { devices, entitlements, prices, stripe } = this.dependencies
    const say = (message: string) => log('error', event, message, { subscription: id })
    let snapshot = await stripe.getSubscription(id)
    const onRecord = entitlements.recorded(id)
    const accountId = snapshot.accountId ?? onRecord?.accountId
    if (!accountId) {
      log('info', event, 'Not of a subscription of ours')
      return false
    }
    if (onRecord && onRecord.accountId !== accountId) {
      say('The subscription is on record for another account')
      return false
    }
    if (!snapshot.accountId) say('Its accountId is gone. Going by the account on record')
    if (!this.has('SELECT 1 FROM user WHERE id = ?', accountId)) {
      if (!this.has('SELECT 1 FROM deleted_account WHERE user_id = ?', accountId)) {
        say('The account is neither here nor deleted')
      } else if (!snapshot.closed) {
        // Said first, as nothing would say it once Stripe has cancelled.
        say('Asking Stripe to cancel, as the account was deleted. Refund what was paid')
        await stripe.cancelSubscription(id)
      }
      return false
    }

    const isRefunded = Boolean(isDisputeLost || snapshot.refund || onRecord?.refundedAt)
    const isOver = isRefunded || snapshot.status === 'ended'
    // Whatever the price, what is over must end.
    const plan =
      PLAN_IDS.find((name) => prices[name] === snapshot.priceId) ??
      (isOver ? onRecord?.plan : undefined)
    if (!plan && !isOver) throw new SubscriptionError('UNKNOWN_PRICE')
    if (!plan) say('It is over, of an unknown price and not on record. Nothing was recorded')
    const record = () => {
      if (plan) entitlements.record(this.toChange(snapshot, accountId, plan, isRefunded))
    }
    if (isRefunded && !snapshot.closed) {
      // On record first: until Stripe has cancelled, the event must come again.
      record()
      if (!snapshot.refund) {
        say('Asking Stripe to cancel, after a refund or a lost dispute. Refund what was paid since')
      }
      await stripe.cancelSubscription(id)
      snapshot = await stripe.getSubscription(id)
    }
    if (!plan) return false
    record()
    devices.reconcile(accountId)
    const paid = entitlements.paidSubscriptions(accountId)
    if (paid.length > 1) {
      log('error', event, 'An account pays for more than one. Cancel and refund one', {
        subscriptions: paid,
      })
    }
    return true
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
