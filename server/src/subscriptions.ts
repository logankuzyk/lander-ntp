import type { DatabaseSync } from 'node:sqlite'

import { PLAN_IDS, type PlanId } from '@/billing/shared/plans.js'

import { orAborted } from './abort.js'
import type { Devices } from './devices.js'
import { CrossedError, type Entitlements, type SubscriptionChange } from './entitlements.js'
import type { PaidTwice } from './paidTwice.js'
import {
  type StripeGateway,
  SubscriptionError,
  type SubscriptionSnapshot,
} from './stripeGateway.js'
import { Turns } from './turns.js'

const tries = 5

export type SubscriptionsDependencies = {
  clock: { now: () => Date }
  db: DatabaseSync
  devices: Devices
  entitlements: Entitlements
  /** Left out where no email is sent: it is only logged then. */
  paidTwice?: Pick<PaidTwice, 'tell'>
  prices: Record<PlanId, string>
  stripe: StripeGateway
}

/** What had us ask Stripe, for the log: an event, by its id and type, or the reconcile. */
export type Cause = { id?: string; type: string }

type UpdateOptions = {
  isDisputeLost?: boolean
  /** Once it is aborted the update ends at once, and touches the database no more. */
  signal?: AbortSignal
}

/** `isRecorded` is false when there was nothing to record it for. */
export type Updated = { isChanged: boolean; isRecorded: boolean }

/** The one way that what Stripe has of a subscription is put on record. */
export class Subscriptions {
  /** One at a time for each, as otherwise what Stripe said first could be recorded last. */
  private readonly turns = new Turns()

  constructor(private readonly dependencies: SubscriptionsDependencies) {}

  /** Has Stripe cancel one, and records nothing of it. One that is cancelled already is no failure. */
  async cancel(id: string): Promise<void> {
    return this.turns.take(id, () => this.dependencies.stripe.cancelSubscription(id))
  }

  /**
   * Asks Stripe about one, and records what it has now. The turns are of this process alone. Against
   * another, such as the owner's command beside the server, an answer is recorded only if nobody
   * has recorded one since we asked. Otherwise ours may be the older, so we ask again.
   */
  async update(id: string, cause: Cause, options: UpdateOptions = {}): Promise<Updated> {
    const { signal } = options
    const work = async () => {
      for (let left = tries - 1; ; left -= 1) {
        signal?.throwIfAborted()
        try {
          return await this.updateOnce(id, cause, options)
        } catch (error) {
          if (!(error instanceof CrossedError) || left === 0) throw error
        }
      }
    }
    return orAborted(this.turns.take(id, work), signal)
  }

  private has(query: string, id: string): boolean {
    return Boolean(this.dependencies.db.prepare(query).get(id))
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

  private async updateOnce(
    id: string,
    cause: Cause,
    { isDisputeLost = false, signal }: UpdateOptions,
  ): Promise<Updated> {
    const { devices, entitlements, prices, stripe } = this.dependencies
    const say = (message: string) => log('error', cause, message, { subscription: id })
    const unrecorded = { isChanged: false, isRecorded: false }
    // Before Stripe is asked, to know whether another process records one meanwhile.
    const onRecord = entitlements.recorded(id)
    let snapshot = await orAborted(stripe.getSubscription(id), signal)
    const accountId = snapshot.accountId ?? onRecord?.accountId
    if (!accountId) {
      log('info', cause, 'Not of a subscription of ours')
      return unrecorded
    }
    if (onRecord && onRecord.accountId !== accountId) {
      say('The subscription is on record for another account')
      return unrecorded
    }
    if (!snapshot.accountId) say('Its accountId is gone. Going by the account on record')
    if (!this.has('SELECT 1 FROM user WHERE id = ?', accountId)) {
      if (!this.has('SELECT 1 FROM deleted_account WHERE user_id = ?', accountId)) {
        say('The account is neither here nor deleted')
      } else if (!snapshot.closed) {
        // Said first, as nothing would say it once Stripe has cancelled.
        say('Asking Stripe to cancel, as the account was deleted. Refund what was paid')
        await orAborted(stripe.cancelSubscription(id), signal)
      }
      return unrecorded
    }

    const isRefunded = Boolean(isDisputeLost || snapshot.refund || onRecord?.refundedAt)
    const isOver = isRefunded || snapshot.status === 'ended'
    // Whatever the price, what is over must end.
    const plan =
      PLAN_IDS.find((name) => prices[name] === snapshot.priceId) ??
      (isOver ? onRecord?.plan : undefined)
    if (!plan && !isOver) throw new SubscriptionError('UNKNOWN_PRICE')
    if (!plan) say('It is over, of an unknown price and not on record. Nothing was recorded')
    let isChanged = false
    let version = onRecord?.version ?? 0
    const record = () => {
      if (!plan) return
      const change = this.toChange(snapshot, accountId, plan, isRefunded)
      isChanged = entitlements.record(change, { closed: snapshot.closed, version }) || isChanged
      version += 1
    }
    if (isRefunded && !snapshot.closed) {
      // On record first: until Stripe has cancelled, the event must come again.
      record()
      if (!snapshot.refund) {
        say('Asking Stripe to cancel, after a refund or a lost dispute. Refund what was paid since')
      }
      await orAborted(stripe.cancelSubscription(id), signal)
      snapshot = await orAborted(stripe.getSubscription(id), signal)
    }
    if (!plan) return unrecorded
    record()
    devices.reconcile(accountId)
    const paid = entitlements.paidSubscriptions(accountId)
    if (paid.length > 1) {
      log('error', cause, 'An account pays for more than one. Cancel and refund one', {
        subscriptions: paid,
      })
      await this.dependencies.paidTwice?.tell(accountId, paid, cause, signal)
    }
    return { isChanged, isRecorded: true }
  }
}

/** Ids, types and our own words alone: an event holds names, addresses and amounts. */
export function log(
  level: 'error' | 'info',
  { id, type }: Cause,
  message: string,
  more: {
    changed?: number
    checked?: number
    error?: string
    failed?: number
    subscription?: string
    subscriptions?: string[]
  } = {},
): void {
  console[level](JSON.stringify({ event: id, level, message, source: 'stripe', type, ...more }))
}
