import { orAborted, pause } from './abort.js'
import type { Entitlements } from './entitlements.js'
import { errorKind } from './errors.js'
import type { StripeGateway } from './stripeGateway.js'
import { log, type Subscriptions } from './subscriptions.js'

/** Longer than a dump is kept, so that none can be restored that is too old for the list. */
const listedMs = 35 * 24 * 60 * 60 * 1000
/** Longer than a dispute takes to be lost. */
const disputedMs = 180 * 24 * 60 * 60 * 1000
/** Between subscriptions, each of which is a few requests. */
const pauseMs = 1000
const cause = { type: 'reconcile' }

/** `failed` also counts a list that Stripe did not give. */
export type Reconciled = { changed: number; checked: number; failed: number }

type Dependencies = {
  clock: { now: () => Date }
  entitlements: Entitlements
  stripe: StripeGateway
  subscriptions: Subscriptions
}

/**
 * Asks Stripe afresh about each subscription that can still change, and about new ones that are not
 * on record. Then it ends the plans that a lost dispute was over. It makes good what the webhook
 * missed or a restore undid, and doing it again is safe.
 */
export class StripeReconciler {
  constructor(private readonly dependencies: Dependencies) {}

  /** For one account, or for all. One that fails is logged, and the rest go on. */
  async run({
    accountId,
    signal,
  }: { accountId?: string; signal?: AbortSignal } = {}): Promise<Reconciled> {
    const { clock, entitlements, stripe, subscriptions } = this.dependencies
    const counts = { changed: 0, checked: 0, failed: 0 }
    const attempt = async <T>(work: () => Promise<T>, failure: string, subscription?: string) => {
      await pause(pauseMs, signal)
      try {
        return await work()
      } catch (error) {
        if (signal?.aborted) throw error
        counts.failed += 1
        log('error', cause, failure, { error: errorKind(error), subscription })
        return undefined
      }
    }
    const check = async (id: string, isDisputeLost = false) => {
      counts.checked += 1
      const update = () => subscriptions.update(id, cause, { isDisputeLost, signal })
      const updated = await attempt(update, 'Failed', id)
      if (updated?.isChanged) counts.changed += 1
    }

    for (const id of entitlements.openSubscriptions(accountId)) await check(id)

    const since = new Date(clock.now().getTime() - listedMs)
    let after: string | undefined
    do {
      const page = await attempt(
        () => orAborted(stripe.listSubscriptions(since, after), signal),
        'The list of new subscriptions failed',
      )
      for (const listed of page?.subscriptions ?? []) {
        // One without an account is of something else that is sold there.
        if (!listed.accountId || (accountId && listed.accountId !== accountId)) continue
        if (!entitlements.recorded(listed.id)) await check(listed.id)
      }
      after = page?.next
    } while (after)

    // What Stripe says of a subscription tells of a dispute over the period now paid for, but one
    // that was lost over any period ends the plan.
    const disputedSince = new Date(clock.now().getTime() - disputedMs)
    const payments = await attempt(
      () => orAborted(stripe.listLostPayments(disputedSince), signal),
      'The list of lost disputes failed',
    )
    for (const payment of payments ?? []) {
      const id = await attempt(
        () => orAborted(stripe.findSubscription(payment), signal),
        'What a lost dispute was over could not be found',
      )
      const recorded = id && entitlements.recorded(id)
      if (!recorded || recorded.refundedAt) continue
      if (!accountId || recorded.accountId === accountId) await check(id, true)
    }
    return counts
  }
}
