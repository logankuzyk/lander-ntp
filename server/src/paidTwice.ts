import type { DatabaseSync } from 'node:sqlite'

import { orAborted } from './abort.js'
import type { MailMessage } from './auth.js'
import { runMigrations } from './database.js'
import { errorKind } from './errors.js'
import { type Cause, log } from './subscriptions.js'

/** Stripe waits for the answer to its event meanwhile. */
const waitAtMostMs = 5000

type Dependencies = {
  clock: { now: () => Date }
  db: DatabaseSync
  send: (message: MailMessage) => Promise<void>
  /** The owner's address. */
  to: string
}

/**
 * Tells the owner by email of an account that pays for more than one subscription, once for the same
 * ones. No code gives money back: the owner refunds one of them at Stripe.
 */
export class PaidTwice {
  private readonly underWay = new Set<string>()

  constructor(private readonly dependencies: Dependencies) {
    runMigrations(dependencies.db, [
      {
        id: 7,
        up: (database) => {
          database.exec(`
            CREATE TABLE paid_twice_email (
              subscriptions TEXT PRIMARY KEY,
              user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
              sent_at TEXT NOT NULL
            );
            CREATE INDEX paid_twice_email_user ON paid_twice_email (user_id);
          `)
        },
      },
    ])
  }

  /** It never fails. An email that was not sent is tried again at the next event or reconcile. */
  async tell(
    accountId: string,
    subscriptions: string[],
    cause: Cause,
    signal?: AbortSignal,
  ): Promise<void> {
    const { clock, db, send, to } = this.dependencies
    const key = subscriptions.join(' ')
    if (this.underWay.has(key)) return
    if (db.prepare('SELECT 1 FROM paid_twice_email WHERE subscriptions = ?').get(key)) return
    this.underWay.add(key)
    const work = async () => {
      try {
        await send({ ...makeEmail(subscriptions), to })
        // The database is about to close, or closed.
        if (signal?.aborted) return
        db.prepare(
          // The account may have been deleted meanwhile.
          `INSERT INTO paid_twice_email (subscriptions, user_id, sent_at)
           SELECT ?, id, ? FROM user WHERE id = ?`,
        ).run(key, clock.now().toISOString(), accountId)
      } catch (error) {
        if (signal?.aborted) return
        log('error', cause, 'The email about it failed', { error: errorKind(error), subscriptions })
      } finally {
        this.underWay.delete(key)
      }
    }
    const limits = [AbortSignal.timeout(waitAtMostMs), ...(signal ? [signal] : [])]
    // One that takes longer goes on, and is noted when it has gone, so that it is not sent again.
    await orAborted(work(), AbortSignal.any(limits)).catch(() => undefined)
  }
}

function makeEmail(subscriptions: string[]): Omit<MailMessage, 'to'> {
  const links = subscriptions.map((id) => `https://dashboard.stripe.com/subscriptions/${id}`)
  const before = 'One account pays for more than one Lander Plus subscription:'
  const after =
    'Choose the one to end, and refund its last payment in full in Stripe. The server then has Stripe cancel it, and the account keeps the other. Nothing is refunded or cancelled until you do.'
  return {
    html: `<p>${before}</p><ul>${links.map((link) => `<li><a href="${link}">${link}</a></li>`).join('')}</ul><p>${after}</p>`,
    subject: 'Lander: someone paid twice',
    text: [before, ...links, after].join('\n\n'),
  }
}
