import { orAborted, pause } from './abort.js'
import type { Entitlements } from './entitlements.js'
import { errorKind } from './errors.js'
import type { StripeGateway } from './stripeGateway.js'
import { log, type Subscriptions } from './subscriptions.js'

/** Longer than a dump is kept, so that none can be restored that is too old for the list. */
const listedMs = 35 * 24 * 60 * 60 * 1000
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
 * on record: it makes good what the webhook missed or a restore undid. Doing it again is safe.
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
    const attempt = async <T>(work: () => Promise<T>, subscription?: string) => {
      await pause(pauseMs, signal)
      try {
        return await work()
      } catch (error) {
        if (signal?.aborted) throw error
        counts.failed += 1
        const message = subscription ? 'Failed' : 'The list of new subscriptions failed'
        log('error', cause, message, { error: errorKind(error), subscription })
        return undefined
      }
    }
    const check = async (id: string) => {
      counts.checked += 1
      const updated = await attempt(() => subscriptions.update(id, cause, { signal }), id)
      if (updated?.isChanged) counts.changed += 1
    }

    for (const id of entitlements.openSubscriptions(accountId)) await check(id)

    const since = new Date(clock.now().getTime() - listedMs)
    let after: string | undefined
    do {
      const page = await attempt(() => orAborted(stripe.listSubscriptions(since, after), signal))
      for (const listed of page?.subscriptions ?? []) {
        // One without an account is of something else that is sold there.
        if (!listed.accountId || (accountId && listed.accountId !== accountId)) continue
        if (!entitlements.recorded(listed.id)) await check(listed.id)
      }
      after = page?.next
    } while (after)
    return counts
  }
}
