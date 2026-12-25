import type { DatabaseSync } from 'node:sqlite'

import { parseUserAgent } from './devices.js'
import { Entitlements } from './entitlements.js'
import { GoogleConnections } from './googleConnections.js'
import { exportIcons } from './icons.js'
import { Photos } from './photos.js'
import { isReviewer, type ReviewerSettings } from './reviewers.js'

export const inactiveAccountAgeMs = 365 * 24 * 60 * 60 * 1000

export function exportAccount(db: DatabaseSync, email: string) {
  const user = db
    .prepare('SELECT id, email, name, createdAt, updatedAt FROM user WHERE lower(email) = ?')
    .get(email.toLowerCase()) as
    { createdAt: string; email: string; id: string; name: string; updatedAt: string } | undefined
  if (!user) return undefined
  const items = db
    .prepare('SELECT item, v, value FROM settings_item WHERE user_id = ? ORDER BY item')
    .all(user.id) as { item: string; v: number; value: string }[]
  const sessions = db
    .prepare(
      'SELECT id, userAgent, createdAt, updatedAt FROM session WHERE userId = ? ORDER BY createdAt',
    )
    .all(user.id) as {
    createdAt: string
    id: string
    updatedAt: string
    userAgent: string | null
  }[]
  const entitlements = new Entitlements(db)
  const photos = new Photos({ db, entitlements })
  return {
    ...entitlements.forExport(user.id),
    devices: sessions.map((session) => ({
      ...parseUserAgent(session.userAgent),
      createdAt: session.createdAt,
      id: session.id,
      lastUsedAt: session.updatedAt,
    })),
    googleConnections: new GoogleConnections({
      clock: { now: () => new Date() },
      db,
      entitlements,
    })
      .list(user.id)
      // Without its secrets, as the export is sent by mail.
      .map(({ account, connected, created, id, needsReconnect }) => ({
        account,
        connected,
        created,
        id,
        needsReconnect,
      })),
    photos: photos.list(user.id),
    photosBlockedSince: photos.blockedSince(user.id),
    settings: {
      ...Object.fromEntries(
        items.map(({ item, v, value }) => [item, { v, value: JSON.parse(value) as unknown }]),
      ),
      ...exportIcons(db, user.id),
    },
    subscriptions: entitlements.subscriptionsForExport(user.id),
    user: {
      createdAt: user.createdAt,
      email: user.email,
      name: user.name,
      updatedAt: user.updatedAt,
    },
  }
}

/** Clears the sign-in codes nobody used, each of which is kept beside an email address. */
export function deleteExpiredCodes(db: DatabaseSync, now: Date): void {
  db.prepare('DELETE FROM verification WHERE expiresAt <= ?').run(now.toISOString())
}

/**
 * Only the rows: whoever asks for a deletion goes through `endAccount`, which first ends what is paid
 * for. `mayDelete` is asked in the transaction, so that nobody else writes between it and the end.
 * Returns whether it deleted the account.
 */
export function deleteAccount(
  db: DatabaseSync,
  userId: string,
  now: Date,
  mayDelete: () => boolean = () => true,
): boolean {
  db.exec('BEGIN IMMEDIATE')
  try {
    const user = db.prepare('SELECT email FROM user WHERE id = ?').get(userId) as
      { email: string } | undefined
    if (!user || !mayDelete()) {
      db.exec('COMMIT')
      return false
    }
    db.prepare(
      `INSERT INTO deleted_account (user_id, deleted_at) VALUES (?, ?)
       ON CONFLICT(user_id) DO UPDATE SET deleted_at = excluded.deleted_at`,
    ).run(userId, now.toISOString())
    const email = user.email.toLowerCase()
    db.prepare('DELETE FROM verification WHERE identifier IN (?, ?, ?)').run(
      `sign-in-otp-${email}`,
      `email-verification-otp-${email}`,
      `forget-password-otp-${email}`,
    )
    db.prepare('DELETE FROM "user" WHERE id = ?').run(userId)
    db.exec('COMMIT')
    return true
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // Preserve the original database error.
    }
    throw error
  }
}

/**
 * It does not ask Stripe anything, so it leaves an account that is paid for or that has an open
 * subscription. The nightly reconcile records when Stripe has closed that, and a later night deletes.
 */
export function deleteInactiveAccounts(
  db: DatabaseSync,
  now: Date,
  reviewers: ReviewerSettings = {},
  onDeleteError?: (userId: string, error: unknown) => void,
): number {
  const settingsTable = db
    .prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'settings_account'")
    .get()
  if (!settingsTable) return 0
  const cutoff = now.getTime() - inactiveAccountAgeMs
  const users = db
    .prepare(
      `SELECT user.id, user.email, user.createdAt, settings_account.user_id AS settingsUserId,
              settings_account.last_used_at AS lastUsedAt, MAX(session.updatedAt) AS lastSessionUse
       FROM user
       LEFT JOIN settings_account ON settings_account.user_id = user.id
       LEFT JOIN session ON session.userId = user.id
       GROUP BY user.id`,
    )
    .all() as {
    createdAt: string
    email: string
    id: string
    lastSessionUse: string | null
    lastUsedAt: number | null
    settingsUserId: string | null
  }[]
  const accounts = users.filter((user) => {
    if (isReviewer(reviewers, user.email)) return false
    const lastUsedAt =
      user.settingsUserId !== null
        ? user.lastUsedAt
        : Date.parse(user.lastSessionUse ?? user.createdAt)
    return lastUsedAt === null || lastUsedAt < cutoff
  })
  const entitlements = new Entitlements(db, { now: () => now })
  let deletedCount = 0
  for (const account of accounts) {
    const mayDelete = () =>
      !entitlements.capabilities(account.id).paid &&
      entitlements.openSubscriptions(account.id).length === 0
    try {
      deletedCount += Number(deleteAccount(db, account.id, now, mayDelete))
    } catch (error) {
      onDeleteError?.(account.id, error)
    }
  }
  return deletedCount
}
