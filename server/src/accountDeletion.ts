import type { DatabaseSync } from 'node:sqlite'

import { deleteAccount } from './accounts.js'
import type { Entitlements } from './entitlements.js'
import { errorKind } from './errors.js'
import type { GoogleConnections } from './googleConnections.js'
import type { Photos } from './photos.js'
import { log, type Subscriptions } from './subscriptions.js'

const cause = { type: 'delete_account' }

type Dependencies = {
  clock: { now: () => Date }
  connections?: Pick<GoogleConnections, 'revoke'>
  db: DatabaseSync
  entitlements: Entitlements
  photos?: Pick<Photos, 'removeFiles'>
  /** Left out when Stripe is not configured. */
  subscriptions?: Pick<Subscriptions, 'cancel'>
}

/**
 * Has Stripe cancel what the account could still be charged for, and then deletes it. This is the
 * way for everyone who asks for a deletion. After `billing_unavailable` nothing was deleted, and
 * asking again carries on. `gone` is an account that was not there, or no longer.
 *
 * Its photos go with its rows, and their files right after. When the store of the files fails, or
 * does not answer for a few seconds, the account is deleted all the same and the files go at night.
 * So it is with its Google connections, and Google that has to revoke them.
 */
export async function endAccount(
  { clock, connections, db, entitlements, photos, subscriptions }: Dependencies,
  accountId: string,
): Promise<'billing_unavailable' | 'deleted' | 'gone'> {
  // Nothing is recorded of these: an account that stays hears of it as of any other cancelling.
  const cancelled = new Set<string>()
  const left = () => entitlements.openSubscriptions(accountId).filter((id) => !cancelled.has(id))
  do {
    for (const id of left()) {
      const refuse = (message: string, error?: string) => {
        log('error', cause, message, { error, subscription: id })
        return 'billing_unavailable' as const
      }
      if (!subscriptions) return refuse('Not deleted, as Stripe is not configured')
      try {
        await subscriptions.cancel(id)
      } catch (error) {
        return refuse('Not deleted, as Stripe did not cancel', errorKind(error))
      }
      cancelled.add(id)
    }
    // One that was recorded while Stripe was asked is cancelled too.
    if (deleteAccount(db, accountId, clock.now(), () => left().length === 0)) {
      await Promise.all([connections?.revoke(), photos?.removeFiles()])
      return 'deleted'
    }
  } while (left().length > 0)
  return 'gone'
}
