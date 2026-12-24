import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { openDatabase } from './database.js'
import { Entitlements } from './entitlements.js'
import { runReconcileStripe } from './reconcileStripe.js'
import { SettingsStore } from './settingsStore.js'
import { FakeStripeGateway } from './stripeGateway.js'

const EMAIL = 'person@example.com'
const OTHER = 'other@example.com'
let directory: string
let databasePath: string
let stripe: FakeStripeGateway
let printed: string[]

function withDatabase<T>(use: (db: ReturnType<typeof openDatabase>) => T): T {
  const db = openDatabase(databasePath)
  try {
    return use(db)
  } finally {
    db.close()
  }
}

const state = (accountId: string) =>
  withDatabase((db) => new Entitlements(db).view(accountId).state)

/** An active one at Stripe, of which nothing is on record. */
function subscribe(accountId: string, id: string) {
  stripe.subscriptions.set(id, {
    accountId,
    cancelsAt: null,
    closed: false,
    customerId: `cus_${accountId}`,
    endedAt: null,
    id,
    periodEnd: new Date('2027-02-01'),
    priceId: 'price_made_up_monthly',
    refund: null,
    status: 'active',
  })
}

function end(id: string) {
  const endedAt = new Date('2027-01-02')
  const before = stripe.subscriptions.get(id)!
  stripe.subscriptions.set(id, { ...before, closed: true, endedAt, status: 'ended' })
}

/** Runs the command with the clock moved on for it. */
async function run(...args: string[]): Promise<void> {
  const work = runReconcileStripe(args, stripe)
  let isDone = false
  const done = () => {
    isDone = true
  }
  work.then(done, done)
  while (!isDone) await vi.advanceTimersByTimeAsync(1000)
  return work
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2027-01-05'), toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  stripe = new FakeStripeGateway()
  directory = mkdtempSync(join(tmpdir(), 'lander-reconcile-'))
  databasePath = join(directory, 'lander.sqlite')
  vi.stubEnv('AUTH_SECRET', 'a'.repeat(32))
  vi.stubEnv('DATABASE_PATH', databasePath)
  vi.stubEnv('STRIPE_MODE', 'test')
  vi.stubEnv('STRIPE_PRICE_MONTHLY', 'price_made_up_monthly')
  vi.stubEnv('STRIPE_PRICE_YEARLY', 'price_made_up_yearly')
  // Made up, and shaped like no real ones.
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_made_up')
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_made_up')
  printed = []
  for (const method of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((line) => {
      printed.push(String(line))
    })
  }
  withDatabase((db) => {
    db.exec(`
      CREATE TABLE user (
        id TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT, createdAt TEXT, updatedAt TEXT
      );
      CREATE TABLE session (
        id TEXT PRIMARY KEY, userId TEXT, userAgent TEXT, createdAt TEXT, updatedAt TEXT,
        expiresAt TEXT
      );
      CREATE TABLE deleted_account (user_id TEXT PRIMARY KEY, deleted_at TEXT NOT NULL);
      INSERT INTO user VALUES ('u1', '${EMAIL}', '', 'created', 'updated');
      INSERT INTO user VALUES ('u2', '${OTHER}', '', 'created', 'updated');
    `)
    new SettingsStore(db)
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  rmSync(directory, { force: true, recursive: true })
})

describe('reconcile-stripe', () => {
  it('sees to all accounts, and prints how many, with no email and no amount', async () => {
    subscribe('u1', 'sub_1')
    subscribe('u2', 'sub_2')
    await run()
    expect(printed).toEqual(['2 checked, 2 changed, 0 failed'])
    expect([state('u1'), state('u2')]).toEqual(['active', 'active'])
    await run()
    expect(printed.at(-1)).toBe('2 checked, 0 changed, 0 failed')
  })

  it('sees to one account, by what is on record and by the list', async () => {
    subscribe('u1', 'sub_1')
    subscribe('u2', 'sub_2')
    await run()
    end('sub_1')
    end('sub_2')
    subscribe('u1', 'sub_3')
    subscribe('u2', 'sub_4')
    const asked = vi.spyOn(stripe, 'getSubscription')
    await run('PERSON@example.com')
    expect(asked.mock.calls).toEqual([['sub_1'], ['sub_3']])
    expect(printed.at(-1)).toBe('2 checked, 2 changed, 0 failed')
    expect(printed.join()).not.toContain('@')
  })

  it('refuses an account that is not there, an empty email included, and asks Stripe nothing', async () => {
    subscribe('u1', 'sub_1')
    const list = vi.spyOn(stripe, 'listSubscriptions')
    await expect(run('nobody@example.com')).rejects.toThrow('Account not found')
    await expect(run('')).rejects.toThrow('Account not found')
    await expect(run(EMAIL, OTHER)).rejects.toThrow(/Usage:/)
    expect(list).not.toHaveBeenCalled()
    expect(state('u1')).toBe('none')
  })

  it('fails when one failed, once the rest are done', async () => {
    subscribe('u1', 'sub_1')
    subscribe('u2', 'sub_2')
    await run()
    stripe.subscriptions.delete('sub_1')
    end('sub_2')
    await expect(run()).rejects.toThrow(/Not all could be checked/)
    expect(printed.at(-1)).toBe('2 checked, 1 changed, 1 failed')
    expect(state('u2')).toBe('ended')
  })

  it('needs Stripe to be set up', async () => {
    for (const name of ['SECRET_KEY', 'WEBHOOK_SECRET', 'PRICE_MONTHLY', 'PRICE_YEARLY']) {
      vi.stubEnv(`STRIPE_${name}`, '')
    }
    await expect(run()).rejects.toThrow(/STRIPE_SECRET_KEY/)
  })
})
