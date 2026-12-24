import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'

import { deleteAccount, deleteInactiveAccounts, exportAccount } from './accounts.js'
import { Entitlements, type SubscriptionChange } from './entitlements.js'
import { SettingsStore } from './settingsStore.js'

const databases: DatabaseSync[] = []
const now = new Date('2026-11-01T00:00:00.000Z')

function makeDatabase() {
  const db = new DatabaseSync(':memory:')
  databases.push(db)
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE user (id TEXT PRIMARY KEY, email TEXT NOT NULL, createdAt TEXT);
    CREATE TABLE session (id TEXT PRIMARY KEY, userId TEXT REFERENCES user(id) ON DELETE CASCADE);
    CREATE TABLE account (id TEXT PRIMARY KEY, userId TEXT REFERENCES user(id) ON DELETE CASCADE);
    CREATE TABLE verification (id TEXT PRIMARY KEY, identifier TEXT);
    CREATE TABLE settings_account (user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE, last_used_at INTEGER);
    CREATE TABLE settings_item (user_id TEXT REFERENCES user(id) ON DELETE CASCADE, item TEXT);
    CREATE TABLE deleted_account (user_id TEXT PRIMARY KEY, deleted_at TEXT NOT NULL);
  `)
  return db
}

afterEach(() => {
  for (const db of databases.splice(0)) db.close()
})

const reviewers = {
  reviewerCode: '482931',
  reviewerEmail: 'reviewer@example.test',
  reviewerPaidEmail: 'reviewer-paid@example.test',
}

describe('account deletion', () => {
  it('records deletion and cascades all account data, and repeats as a no-op', () => {
    const db = makeDatabase()
    db.exec(`
      INSERT INTO user (id, email) VALUES ('u1', 'B@X.COM');
      INSERT INTO session VALUES ('s1', 'u1');
      INSERT INTO account VALUES ('a1', 'u1');
      INSERT INTO verification VALUES ('v1', 'sign-in-otp-b@x.com');
      INSERT INTO verification VALUES ('v2', 'email-verification-otp-b@x.com');
      INSERT INTO verification VALUES ('v3', 'forget-password-otp-b@x.com');
      INSERT INTO verification VALUES ('v4', 'sign-in-otp-bob@x.com');
      INSERT INTO settings_account VALUES ('u1', 1);
      INSERT INTO settings_item VALUES ('u1', 'layout');
    `)

    expect(deleteAccount(db, 'u1', now)).toBe(true)
    expect(deleteAccount(db, 'u1', new Date(now.getTime() + 60_000))).toBe(false)
    for (const table of ['user', 'session', 'account', 'settings_account', 'settings_item']) {
      expect(db.prepare(`SELECT * FROM ${table}`).all(), table).toEqual([])
    }
    expect(db.prepare('SELECT id, identifier FROM verification').all()).toEqual([
      { id: 'v4', identifier: 'sign-in-otp-bob@x.com' },
    ])
    expect(db.prepare('SELECT user_id, deleted_at FROM deleted_account').all()).toEqual([
      { deleted_at: now.toISOString(), user_id: 'u1' },
    ])
  })

  it('goes ahead only if it may, as asked where nobody else can write', () => {
    const db = makeDatabase()
    db.exec("INSERT INTO user (id, email) VALUES ('u1', 'b@x.com')")
    const mayDelete = (answer: boolean) => () => {
      expect(db.isTransaction).toBe(true)
      return answer
    }
    expect(deleteAccount(db, 'u1', now, mayDelete(false))).toBe(false)
    expect(db.isTransaction).toBe(false)
    expect(db.prepare('SELECT id FROM user').all()).toEqual([{ id: 'u1' }])
    expect(db.prepare('SELECT * FROM deleted_account').all()).toEqual([])
    expect(deleteAccount(db, 'u1', now, mayDelete(true))).toBe(true)
  })

  it('removes accounts unused for over twelve months and exempts both reviewers', () => {
    const db = makeDatabase()
    db.exec('ALTER TABLE session ADD COLUMN updatedAt TEXT')
    const elevenMonthsAgo = new Date(now)
    elevenMonthsAgo.setUTCMonth(elevenMonthsAgo.getUTCMonth() - 11)
    const thirteenMonthsAgo = new Date(now)
    thirteenMonthsAgo.setUTCMonth(thirteenMonthsAgo.getUTCMonth() - 13)
    const stamp = (date: Date) => date.getTime()
    db.prepare('INSERT INTO user (id, email) VALUES (?, ?)').run('recent', 'recent@example.test')
    db.prepare('INSERT INTO settings_account VALUES (?, ?)').run('recent', stamp(elevenMonthsAgo))
    db.prepare('INSERT INTO user (id, email) VALUES (?, ?)').run('stale', 'stale@example.test')
    db.prepare('INSERT INTO settings_account VALUES (?, ?)').run('stale', stamp(thirteenMonthsAgo))
    for (const id of ['reviewer', 'reviewer-paid']) {
      db.prepare('INSERT INTO user (id, email) VALUES (?, ?)').run(id, `${id}@example.test`)
      db.prepare('INSERT INTO settings_account VALUES (?, ?)').run(id, stamp(thirteenMonthsAgo))
    }

    expect(deleteInactiveAccounts(db, now, reviewers)).toBe(1)
    expect(db.prepare('SELECT id FROM user ORDER BY id').all()).toEqual([
      { id: 'recent' },
      { id: 'reviewer' },
      { id: 'reviewer-paid' },
    ])
    // Without the settings they are accounts like any other.
    expect(deleteInactiveAccounts(db, now)).toBe(2)
  })

  it('keeps unused accounts that are paid for or have an open subscription', () => {
    const db = makeDatabase()
    db.exec('ALTER TABLE session ADD COLUMN updatedAt TEXT')
    const entitlements = new Entitlements(db, { now: () => now })
    const add = (id: string) => {
      db.prepare('INSERT INTO user (id, email) VALUES (?, ?)').run(id, `${id}@example.test`)
      db.prepare('INSERT INTO settings_account VALUES (?, 1)').run(id)
    }
    const subscribe = (
      accountId: string,
      status: SubscriptionChange['status'],
      { closed = false, refundedAt = null as Date | null, version = 0 } = {},
    ) =>
      entitlements.record(
        {
          accountId,
          cancelsAt: null,
          customerId: 'cus_1',
          endedAt: status === 'ended' ? now : null,
          // Long past: whether it is paid for goes by what Stripe said last.
          periodEnd: new Date('2025-01-01'),
          plan: 'monthly',
          refundedAt,
          status,
          subscriptionId: `sub_${accountId}`,
        },
        { closed, version },
      )
    const subscribed = ['active', 'closed', 'incomplete', 'past_due', 'refunded', 'unpaid']
    for (const id of [...subscribed, 'complimentary', 'free', 'revoked']) add(id)
    subscribe('active', 'active')
    subscribe('past_due', 'past_due')
    subscribe('incomplete', 'incomplete')
    subscribe('refunded', 'active', { refundedAt: now })
    subscribe('unpaid', 'ended')
    subscribe('closed', 'ended', { closed: true })
    entitlements.grantComplimentary('complimentary')
    entitlements.grantComplimentary('revoked')
    entitlements.revokeComplimentary('revoked')

    const left = () =>
      (db.prepare('SELECT id FROM user ORDER BY id').all() as { id: string }[]).map(({ id }) => id)
    expect(deleteInactiveAccounts(db, now)).toBe(3)
    const kept = ['active', 'complimentary', 'incomplete', 'past_due', 'refunded', 'unpaid']
    expect(left()).toEqual(kept)

    // As the nightly reconcile records it, once Stripe has closed it.
    subscribe('unpaid', 'ended', { closed: true, version: 1 })
    expect(deleteInactiveAccounts(db, now)).toBe(1)
    expect(left()).toEqual(kept.filter((id) => id !== 'unpaid'))
  })

  it('keeps accounts without a settings record and accounts exactly at the cutoff', () => {
    const db = makeDatabase()
    db.exec('ALTER TABLE session ADD COLUMN updatedAt TEXT')
    const cutoff = now.getTime() - 365 * 24 * 60 * 60 * 1000
    db.prepare('INSERT INTO user (id, email) VALUES (?, ?)').run('no-settings', 'new@example.test')
    db.prepare('INSERT INTO user (id, email) VALUES (?, ?)').run(
      'boundary',
      'boundary@example.test',
    )
    db.prepare('INSERT INTO settings_account VALUES (?, ?)').run('boundary', cutoff)

    expect(deleteInactiveAccounts(db, now)).toBe(0)
    expect(db.prepare('SELECT id FROM user ORDER BY id').all()).toEqual([
      { id: 'boundary' },
      { id: 'no-settings' },
    ])
  })

  it('uses account creation or latest session activity when settings are missing', () => {
    const db = makeDatabase()
    db.exec(`
      ALTER TABLE session ADD COLUMN updatedAt TEXT;
    `)
    const oldDate = new Date(now.getTime() - 13 * 30 * 24 * 60 * 60 * 1000).toISOString()
    db.prepare('INSERT INTO user (id, email, createdAt) VALUES (?, ?, ?)').run(
      'old',
      'old@example.test',
      oldDate,
    )
    db.prepare('INSERT INTO user (id, email, createdAt) VALUES (?, ?, ?)').run(
      'active',
      'active@example.test',
      oldDate,
    )
    db.prepare('INSERT INTO session (id, userId, updatedAt) VALUES (?, ?, ?)').run(
      'recent-session',
      'active',
      now.toISOString(),
    )

    expect(deleteInactiveAccounts(db, now)).toBe(1)
    expect(db.prepare('SELECT id FROM user').all()).toEqual([{ id: 'active' }])
  })

  it('does not delete accounts when the settings table is unavailable', () => {
    const db = new DatabaseSync(':memory:')
    databases.push(db)
    db.exec('CREATE TABLE user (id TEXT PRIMARY KEY, email TEXT NOT NULL)')
    db.prepare('INSERT INTO user (id, email) VALUES (?, ?)').run('u1', 'person@example.test')

    expect(deleteInactiveAccounts(db, now)).toBe(0)
    expect(db.prepare('SELECT id FROM user').all()).toEqual([{ id: 'u1' }])
  })

  it('cleans never-used settings rows and matches reviewer addresses without case sensitivity', () => {
    const db = makeDatabase()
    db.exec('ALTER TABLE session ADD COLUMN updatedAt TEXT')
    db.prepare('INSERT INTO user (id, email) VALUES (?, ?)').run('never-used', 'never@example.test')
    db.prepare('INSERT INTO settings_account VALUES (?, NULL)').run('never-used')
    db.prepare('INSERT INTO user (id, email) VALUES (?, ?)').run(
      'reviewer',
      'Reviewer@Example.test',
    )
    db.prepare('INSERT INTO settings_account VALUES (?, ?)').run(
      'reviewer',
      now.getTime() - 13 * 30 * 24 * 60 * 60 * 1000,
    )

    expect(deleteInactiveAccounts(db, now, reviewers)).toBe(1)
    expect(db.prepare('SELECT id FROM user').all()).toEqual([{ id: 'reviewer' }])
  })

  it('exports an account when the requested email uses different casing', () => {
    const db = makeDatabase()
    db.exec(`
      ALTER TABLE user ADD COLUMN name TEXT;
      ALTER TABLE user ADD COLUMN updatedAt TEXT;
      ALTER TABLE session ADD COLUMN userAgent TEXT;
      ALTER TABLE session ADD COLUMN createdAt TEXT;
      ALTER TABLE session ADD COLUMN updatedAt TEXT;
      ALTER TABLE settings_item ADD COLUMN v INTEGER;
      ALTER TABLE settings_item ADD COLUMN value TEXT;
    `)
    db.prepare(
      'INSERT INTO user (id, email, name, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)',
    ).run('u1', 'person@example.test', 'Person', 'created', 'updated')

    expect(exportAccount(db, 'PERSON@EXAMPLE.TEST')?.user.email).toBe('person@example.test')
  })

  it('exports settings and reduced devices without IP addresses or tokens', () => {
    const db = makeDatabase()
    db.exec(`
      ALTER TABLE user ADD COLUMN name TEXT;
      ALTER TABLE user ADD COLUMN updatedAt TEXT;
      ALTER TABLE session ADD COLUMN userAgent TEXT;
      ALTER TABLE session ADD COLUMN ipAddress TEXT;
      ALTER TABLE session ADD COLUMN createdAt TEXT;
      ALTER TABLE session ADD COLUMN updatedAt TEXT;
      ALTER TABLE settings_item ADD COLUMN v INTEGER;
      ALTER TABLE settings_item ADD COLUMN value TEXT;
    `)
    db.prepare(
      'INSERT INTO user (id, email, name, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)',
    ).run('u1', 'person@example.test', 'Person', 'created', 'updated')
    db.prepare(
      'INSERT INTO session (id, userId, userAgent, ipAddress, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)',
    ).run('s1', 'u1', 'Chrome/120.0 (Mac OS X)', '192.0.2.1', 'created', 'used')
    db.prepare('INSERT INTO settings_item (user_id, item, v, value) VALUES (?, ?, ?, ?)').run(
      'u1',
      'layout',
      1,
      '{"v":1}',
    )

    const exported = exportAccount(db, 'person@example.test')

    expect(exported).toMatchObject({
      devices: [{ browser: 'Chrome', id: 's1', lastUsedAt: 'used', os: 'macOS' }],
      settings: { layout: { v: 1, value: { v: 1 } } },
      user: { email: 'person@example.test' },
    })
    expect(JSON.stringify(exported)).not.toContain('192.0.2.1')
    expect(JSON.stringify(exported)).not.toContain('ipAddress')
    expect(JSON.stringify(exported)).not.toContain('accessToken')
  })

  it('exports and deletes a background, favourites and icons too', () => {
    const db = new DatabaseSync(':memory:')
    databases.push(db)
    db.exec(`
      CREATE TABLE user (id TEXT PRIMARY KEY, email TEXT, name TEXT, createdAt TEXT, updatedAt TEXT);
      CREATE TABLE session (id TEXT, userId TEXT, userAgent TEXT, createdAt TEXT, updatedAt TEXT);
      CREATE TABLE verification (id TEXT PRIMARY KEY, identifier TEXT);
      CREATE TABLE deleted_account (user_id TEXT PRIMARY KEY, deleted_at TEXT NOT NULL);
      INSERT INTO user (id, email) VALUES ('u1', 'person@example.test');
    `)
    const store = new SettingsStore(db)
    const items = {
      background: { colour: '#123456', kind: 'colour', v: 1 },
      favourites: { ids: ['a'], v: 1 },
      'icon:abcdefgh': { data: 'data:image/png;base64,YQ==', v: 1 },
    }
    for (const [name, value] of Object.entries(items)) store.put('u1', name, value)

    expect(exportAccount(db, 'person@example.test')?.settings).toEqual(
      Object.fromEntries(Object.entries(items).map(([name, value]) => [name, { v: 1, value }])),
    )

    expect(deleteAccount(db, 'u1', now)).toBe(true)
    for (const table of ['settings_item', 'settings_icon', 'settings_content']) {
      expect(db.prepare(`SELECT * FROM ${table}`).all(), table).toEqual([])
    }
  })
})
