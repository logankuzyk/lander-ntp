import type { DatabaseSync } from 'node:sqlite'

import { type Capabilities, capabilities } from '@/billing/shared/capabilities.js'
import { type Entitlement, NO_ENTITLEMENT } from '@/billing/shared/entitlement.js'
import type { PlanId } from '@/billing/shared/plans.js'

import { runMigrations } from './database.js'

/** One subscription as it stands now. Everything but `refundedAt` replaces what was recorded. */
export type SubscriptionChange = {
  accountId: string
  cancelsAt: Date | null
  customerId: string
  endedAt: Date | null
  periodEnd: Date | null
  plan: PlanId
  /** When all of it was refunded, or a dispute lost. Once recorded it stays. */
  refundedAt: Date | null
  /** Our own words, not Stripe's. `incomplete` is not paid yet, and counts for nothing. */
  status: 'active' | 'ended' | 'incomplete' | 'past_due'
  subscriptionId: string
}

type SubscriptionRow = {
  cancels_at: string | null
  ended_at: string | null
  period_end: string | null
  plan: PlanId
  refunded_at: string | null
  status: SubscriptionChange['status']
}

/** Another process has recorded something of the subscription since it was read. */
export class CrossedError extends Error {
  override readonly name = 'CrossedError'
}

/** Whether the reviewer settings do it, and not the owner by hand. */
type Giver = { bySetting?: boolean }

const stateRank = { active: 0, ended: 2, none: 3, past_due: 1 } as const

/** What each account has paid for or been given, and the count of its changes. */
export class Entitlements {
  constructor(
    private readonly db: DatabaseSync,
    private readonly clock: { now: () => Date } = { now: () => new Date() },
  ) {
    runMigrations(db, [
      {
        id: 2,
        up: (database) => {
          database.exec(`
            CREATE TABLE subscription (
              id TEXT PRIMARY KEY,
              user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
              customer_id TEXT NOT NULL,
              status TEXT NOT NULL,
              plan TEXT NOT NULL,
              period_end TEXT,
              cancels_at TEXT,
              ended_at TEXT,
              refunded_at TEXT,
              updated_at TEXT NOT NULL
            );
            CREATE INDEX subscription_user ON subscription (user_id);
            CREATE TABLE entitlement_grant (
              id INTEGER PRIMARY KEY,
              user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
              kind TEXT NOT NULL,
              note TEXT,
              created_at TEXT NOT NULL,
              revoked_at TEXT
            );
            CREATE UNIQUE INDEX entitlement_grant_standing
              ON entitlement_grant (user_id, kind) WHERE revoked_at IS NULL;
            CREATE TABLE account_flag (
              user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
              flag TEXT NOT NULL,
              PRIMARY KEY (user_id, flag)
            );
            CREATE TABLE entitlement_account (
              user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
              rev INTEGER NOT NULL
            );
          `)
        },
      },
      {
        id: 4,
        up: (database) => {
          // Of the rows there are it is not known whether they are closed, so they are asked about.
          database.exec(`
            ALTER TABLE subscription ADD COLUMN closed INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE subscription ADD COLUMN version INTEGER NOT NULL DEFAULT 0;
          `)
        },
      },
      {
        id: 5,
        up: (database) => {
          // The rows there are were all given by hand.
          database.exec(`
            ALTER TABLE entitlement_grant ADD COLUMN by_setting INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE account_flag ADD COLUMN by_setting INTEGER NOT NULL DEFAULT 0;
          `)
        },
      },
    ])
  }

  /** What the account may do now. */
  capabilities(accountId: string): Capabilities {
    return capabilities(this.view(accountId), this.clock.now())
  }

  /**
   * The customer at Stripe through whom the account pays, or last did, or undefined when it never has.
   * One that bought twice may have several.
   */
  customerOf(accountId: string): string | undefined {
    const subscription = this.db
      .prepare(
        `SELECT customer_id FROM subscription WHERE user_id = ? AND status != 'incomplete'
         ORDER BY status IN ('active', 'past_due') AND refunded_at IS NULL DESC, period_end DESC, id
         LIMIT 1`,
      )
      .get(accountId) as { customer_id: string } | undefined
    return subscription?.customer_id
  }

  /** What the account's export says of all this. */
  forExport(accountId: string) {
    const subscriptions = this.db
      .prepare('SELECT id FROM subscription WHERE user_id = ? ORDER BY id')
      .all(accountId) as { id: string }[]
    return {
      entitlement: this.view(accountId),
      preview: this.isPreview(accountId),
      subscriptionIds: subscriptions.map(({ id }) => id),
    }
  }

  /** All that is on record of the account's subscriptions, for whoever asks for a copy. */
  subscriptionsForExport(accountId: string) {
    return this.db
      .prepare(
        `SELECT id, customer_id AS customerId, status, plan, period_end AS periodEnd,
           cancels_at AS cancelsAt, ended_at AS endedAt, refunded_at AS refundedAt,
           updated_at AS updatedAt
         FROM subscription WHERE user_id = ? ORDER BY id`,
      )
      .all(accountId)
  }

  /** The accounts that have a plan or a preview mark that the reviewer settings gave. */
  givenBySetting(): { accountId: string; email: string }[] {
    return this.db
      .prepare(
        `SELECT id AS accountId, email FROM user WHERE id IN (
           SELECT user_id FROM entitlement_grant WHERE by_setting = 1 AND revoked_at IS NULL
           UNION SELECT user_id FROM account_flag WHERE by_setting = 1
         ) ORDER BY id`,
      )
      .all() as { accountId: string; email: string }[]
  }

  /**
   * Each write below returns whether it changed anything. What the owner gives by hand takes the
   * place of what the settings gave, and never the other way round.
   */
  grantComplimentary(accountId: string, note?: string, { bySetting = false }: Giver = {}): boolean {
    return this.write(
      accountId,
      () =>
        this.db
          .prepare(
            `INSERT INTO entitlement_grant (user_id, kind, note, created_at, by_setting)
             VALUES (?, 'complimentary', ?, ?, ?)
             ON CONFLICT(user_id, kind) WHERE revoked_at IS NULL DO UPDATE SET
               note = excluded.note,
               by_setting = 0
             WHERE by_setting = 1 AND excluded.by_setting = 0`,
          )
          .run(accountId, note ?? null, this.clock.now().toISOString(), Number(bySetting)).changes,
    )
  }

  isPreview(accountId: string): boolean {
    return Boolean(
      this.db
        .prepare("SELECT 1 FROM account_flag WHERE user_id = ? AND flag = 'preview'")
        .get(accountId),
    )
  }

  markPreview(accountId: string, { bySetting = false }: Giver = {}): boolean {
    return this.write(
      accountId,
      () =>
        this.db
          .prepare(
            `INSERT INTO account_flag (user_id, flag, by_setting) VALUES (?, 'preview', ?)
             ON CONFLICT(user_id, flag) DO UPDATE SET by_setting = 0
             WHERE by_setting = 1 AND excluded.by_setting = 0`,
          )
          .run(accountId, Number(bySetting)).changes,
    )
  }

  /** The subscriptions, of one account or of all, that can still change at Stripe. */
  openSubscriptions(accountId?: string): string[] {
    const subscriptions = this.db
      .prepare(
        'SELECT id FROM subscription WHERE closed = 0 AND user_id = COALESCE(?, user_id) ORDER BY id',
      )
      .all(accountId ?? null) as { id: string }[]
    return subscriptions.map(({ id }) => id)
  }

  /** The subscriptions the account pays for now. More than one is one too many. */
  paidSubscriptions(accountId: string): string[] {
    const subscriptions = this.db
      .prepare(
        `SELECT id FROM subscription
         WHERE user_id = ? AND status IN ('active', 'past_due') AND refunded_at IS NULL
         ORDER BY id`,
      )
      .all(accountId) as { id: string }[]
    return subscriptions.map(({ id }) => id)
  }

  /**
   * Throws when there is no such account, and when the subscription is another's: it never moves.
   * `asked` is for what Stripe answered: whether it is closed there, and the `version` on record
   * before it was asked, 0 for none. When that is no longer the version it throws `CrossedError`.
   * Neither is part of the entitlement, so neither raises `rev`.
   */
  record(change: SubscriptionChange, asked?: { closed: boolean; version: number }): boolean {
    const { accountId, customerId, plan, status, subscriptionId } = change
    return this.write(accountId, () => {
      const existing = this.db
        .prepare('SELECT user_id, version FROM subscription WHERE id = ?')
        .get(subscriptionId) as { user_id: string; version: number } | undefined
      if (asked && (existing?.version ?? 0) !== asked.version) {
        throw new CrossedError('The subscription was recorded meanwhile')
      }
      if (existing && existing.user_id !== accountId) {
        throw new Error('The subscription is of another account')
      }
      const { changes } = this.db
        .prepare(
          `INSERT INTO subscription (id, user_id, customer_id, status, plan, period_end,
             cancels_at, ended_at, refunded_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             customer_id = excluded.customer_id,
             status = excluded.status,
             plan = excluded.plan,
             period_end = excluded.period_end,
             cancels_at = excluded.cancels_at,
             ended_at = excluded.ended_at,
             refunded_at = COALESCE(refunded_at, excluded.refunded_at),
             updated_at = excluded.updated_at
           WHERE (customer_id, status, plan, period_end, cancels_at, ended_at, refunded_at)
             IS NOT (excluded.customer_id, excluded.status, excluded.plan, excluded.period_end,
               excluded.cancels_at, excluded.ended_at, COALESCE(refunded_at, excluded.refunded_at))`,
        )
        .run(
          subscriptionId,
          accountId,
          customerId,
          status,
          plan,
          change.periodEnd?.toISOString() ?? null,
          change.cancelsAt?.toISOString() ?? null,
          change.endedAt?.toISOString() ?? null,
          change.refundedAt?.toISOString() ?? null,
          this.clock.now().toISOString(),
        )
      // Also when nothing changed: an answer that was asked for before this one is still the older.
      this.db
        .prepare(
          'UPDATE subscription SET version = version + 1, closed = COALESCE(?, closed) WHERE id = ?',
        )
        .run(asked ? Number(asked.closed) : null, subscriptionId)
      return changes
    })
  }

  /** What is on record of a subscription, whatever its account. Each `record` raises `version`. */
  recorded(subscriptionId: string):
    | (Pick<SubscriptionChange, 'accountId' | 'endedAt' | 'plan' | 'refundedAt'> & {
        version: number
      })
    | undefined {
    const row = this.db
      .prepare(
        'SELECT user_id, plan, ended_at, refunded_at, version FROM subscription WHERE id = ?',
      )
      .get(subscriptionId) as
      | (Pick<SubscriptionRow, 'ended_at' | 'plan' | 'refunded_at'> & {
          user_id: string
          version: number
        })
      | undefined
    return (
      row && {
        accountId: row.user_id,
        endedAt: row.ended_at === null ? null : new Date(row.ended_at),
        plan: row.plan,
        refundedAt: row.refunded_at === null ? null : new Date(row.refunded_at),
        version: row.version,
      }
    )
  }

  /** How many writes have changed something for the account. */
  rev(accountId: string): number {
    const account = this.db
      .prepare('SELECT rev FROM entitlement_account WHERE user_id = ?')
      .get(accountId) as { rev: number } | undefined
    return account?.rev ?? 0
  }

  /** By the settings, only a plan that they gave. */
  revokeComplimentary(accountId: string, { bySetting = false }: Giver = {}): boolean {
    return this.write(
      accountId,
      () =>
        this.db
          .prepare(
            `UPDATE entitlement_grant SET revoked_at = ?
             WHERE user_id = ? AND kind = 'complimentary' AND revoked_at IS NULL
               AND by_setting >= ?`,
          )
          .run(this.clock.now().toISOString(), accountId, Number(bySetting)).changes,
    )
  }

  /** The subscriptions on record of a customer at Stripe. */
  subscriptionsOfCustomer(customerId: string): string[] {
    const subscriptions = this.db
      .prepare('SELECT id FROM subscription WHERE customer_id = ? ORDER BY id')
      .all(customerId) as { id: string }[]
    return subscriptions.map(({ id }) => id)
  }

  /** By the settings, only a mark that they gave. */
  unmarkPreview(accountId: string, { bySetting = false }: Giver = {}): boolean {
    return this.write(
      accountId,
      () =>
        this.db
          .prepare(
            "DELETE FROM account_flag WHERE user_id = ? AND flag = 'preview' AND by_setting >= ?",
          )
          .run(accountId, Number(bySetting)).changes,
    )
  }

  /**
   * The account's rows as one Entitlement. It never goes by the time: a sync read answers 304 until
   * `rev` changes, which would hide that a date had passed.
   */
  view(accountId: string): Entitlement {
    const subscriptions = this.db
      .prepare(
        `SELECT status, plan, period_end, cancels_at, ended_at, refunded_at
         FROM subscription WHERE user_id = ? ORDER BY id`,
      )
      .all(accountId) as SubscriptionRow[]
    const grants = this.db
      .prepare('SELECT revoked_at FROM entitlement_grant WHERE user_id = ? ORDER BY id')
      .all(accountId) as { revoked_at: string | null }[]
    // A grant has no period end and the sort is stable, so an active subscription comes before one.
    const [first] = [...subscriptions.map(viewSubscription), ...grants.map(viewGrant)].sort(compare)
    return first ?? NO_ENTITLEMENT
  }

  private write(accountId: string, change: () => bigint | number): boolean {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const changed = Number(change()) > 0
      if (changed) {
        this.db
          .prepare(
            `INSERT INTO entitlement_account (user_id, rev) VALUES (?, 1)
             ON CONFLICT(user_id) DO UPDATE SET rev = rev + 1`,
          )
          .run(accountId)
      }
      this.db.exec('COMMIT')
      return changed
    } catch (error) {
      try {
        this.db.exec('ROLLBACK')
      } catch {
        // Keep the original SQLite failure.
      }
      throw error
    }
  }
}

function viewSubscription(row: SubscriptionRow): Entitlement {
  const { cancels_at, ended_at, period_end, plan, refunded_at, status } = row
  if (status === 'ended' || refunded_at !== null) {
    // The Lapse began at whichever came first.
    const [endedAt = null] = [ended_at, refunded_at].filter((time) => time !== null).sort()
    return { cancelsAt: null, endedAt, periodEnd: period_end, plan, state: 'ended', v: 1 }
  }
  if (status === 'incomplete') return NO_ENTITLEMENT
  return { cancelsAt: cancels_at, endedAt: null, periodEnd: period_end, plan, state: status, v: 1 }
}

const viewGrant = ({ revoked_at }: { revoked_at: string | null }): Entitlement => ({
  ...NO_ENTITLEMENT,
  endedAt: revoked_at,
  plan: 'complimentary',
  state: revoked_at === null ? 'active' : 'ended',
})

/** The one that counts first. Times are all in one ISO form, which sorts as text. */
function compare(left: Entitlement, right: Entitlement): number {
  const byState = stateRank[left.state] - stateRank[right.state]
  if (byState !== 0) return byState
  if (left.state === 'ended') return latestFirst(left.endedAt, right.endedAt)
  return latestFirst(left.periodEnd, right.periodEnd)
}

function latestFirst(left: string | null, right: string | null): number {
  if (left === right) return 0
  return (left ?? '') > (right ?? '') ? -1 : 1
}
