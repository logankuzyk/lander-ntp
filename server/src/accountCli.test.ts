import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { NO_ENTITLEMENT } from '@/billing/shared/entitlement.js'

import { runAccountCommand } from './accountCli.js'
import { openDatabase } from './database.js'
import { Devices } from './devices.js'
import { Entitlements } from './entitlements.js'
import { FakeImageProcessor } from './images.js'
import { createDirectoryObjectStore } from './objectStore.js'
import { Photos } from './photos.js'
import { SettingsStore } from './settingsStore.js'
import { FakeStripeGateway, StripeFailure } from './stripeGateway.js'

const EMAIL = 'person@example.com'
const complimentary = { ...NO_ENTITLEMENT, plan: 'complimentary', state: 'active' }
let directory: string
let databasePath: string
let stripe: FakeStripeGateway | undefined

/** Runs one command, and gives what it printed. */
async function run(...args: string[]): Promise<string> {
  const print = vi.spyOn(console, 'info').mockImplementation(() => undefined)
  await runAccountCommand(args, stripe)
  const printed = print.mock.calls.map(([line]) => String(line)).join('\n')
  print.mockRestore()
  return printed
}

const show = async (command = 'show-entitlement') =>
  JSON.parse(await run(command, EMAIL)) as Record<string, unknown>

function withDatabase<T>(use: (db: ReturnType<typeof openDatabase>) => T): T {
  const db = openDatabase(databasePath)
  try {
    return use(db)
  } finally {
    db.close()
  }
}

/** An active one, at Stripe and on record. */
function subscribe(gateway = new FakeStripeGateway()) {
  const periodEnd = new Date('2027-02-01')
  const both = { cancelsAt: null, customerId: 'cus_1', endedAt: null, periodEnd }
  gateway.subscriptions.set('sub_1', {
    ...both,
    accountId: 'u1',
    closed: false,
    id: 'sub_1',
    priceId: 'price_made_up_monthly',
    refund: null,
    status: 'active',
  })
  withDatabase((db) =>
    new Entitlements(db).record({
      ...both,
      accountId: 'u1',
      plan: 'monthly',
      refundedAt: null,
      status: 'active',
      subscriptionId: 'sub_1',
    }),
  )
  return gateway
}

function configureStripe() {
  vi.stubEnv('STRIPE_MODE', 'test')
  vi.stubEnv('STRIPE_PRICE_MONTHLY', 'price_made_up_monthly')
  vi.stubEnv('STRIPE_PRICE_YEARLY', 'price_made_up_yearly')
  // Made up, and shaped like no real ones.
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_made_up')
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_made_up')
}

const listDeleted = () =>
  withDatabase((db) => db.prepare('SELECT user_id FROM deleted_account').all())

beforeEach(() => {
  stripe = undefined
  for (const name of ['SECRET_KEY', 'WEBHOOK_SECRET', 'PRICE_MONTHLY', 'PRICE_YEARLY']) {
    vi.stubEnv(`STRIPE_${name}`, '')
  }
  directory = mkdtempSync(join(tmpdir(), 'lander-account-'))
  databasePath = join(directory, 'lander.sqlite')
  vi.stubEnv('AUTH_SECRET', 'a'.repeat(32))
  vi.stubEnv('DATABASE_PATH', databasePath)
  vi.stubEnv('OBJECT_STORE_DIR', join(directory, 'objects'))
  vi.stubEnv('PHOTOS_DIR', join(directory, 'photos'))
  withDatabase((db) => {
    db.exec(`
      CREATE TABLE user (
        id TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT, createdAt TEXT, updatedAt TEXT
      );
      CREATE TABLE session (
        id TEXT PRIMARY KEY, userId TEXT, userAgent TEXT, createdAt TEXT, updatedAt TEXT,
        expiresAt TEXT
      );
      CREATE TABLE verification (id TEXT PRIMARY KEY, identifier TEXT);
      CREATE TABLE deleted_account (user_id TEXT PRIMARY KEY, deleted_at TEXT NOT NULL);
      INSERT INTO user VALUES ('u1', '${EMAIL}', '', 'created', 'updated');
    `)
    new SettingsStore(db)
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  rmSync(directory, { force: true, recursive: true })
})

describe('account CLI', () => {
  it('gives and revokes a complimentary plan, and says when nothing changed', async () => {
    expect(await run('revoke-complimentary', EMAIL)).toMatch(/^Nothing changed/)
    expect(await run('grant-complimentary', 'PERSON@example.com', 'Helped', 'test')).toBe(
      'Complimentary plan given',
    )
    expect(await show()).toMatchObject({ entitlement: complimentary })
    expect(withDatabase((db) => db.prepare('SELECT note FROM entitlement_grant').get())).toEqual({
      note: 'Helped test',
    })
    expect(await run('grant-complimentary', EMAIL)).toMatch(/^Nothing changed/)
    expect(await run('revoke-complimentary', EMAIL)).toBe('Complimentary plan revoked')
    expect(await show()).toMatchObject({ entitlement: { state: 'ended' } })
    expect(await run('revoke-complimentary', EMAIL)).toMatch(/^Nothing changed/)
  })

  it('lets in the devices that wait when it gives a complimentary plan', async () => {
    const waiting = withDatabase((db) => {
      const devices = new Devices(db, () => 3)
      const now = Date.now()
      return ['one', 'two', 'three', 'four'].filter((id) => {
        db.prepare('INSERT INTO session VALUES (?, ?, NULL, ?, ?, ?, 0)').run(
          id,
          'u1',
          new Date(now).toISOString(),
          new Date(now).toISOString(),
          new Date(now + 60_000).toISOString(),
        )
        return devices.admit('u1', id)
      })
    })
    expect(waiting).toEqual(['four'])
    await run('grant-complimentary', EMAIL)

    const pending = withDatabase((db) =>
      db.prepare('SELECT id FROM session WHERE pending = 1').all(),
    )
    expect(pending).toEqual([])
  })

  it('marks and unmarks a preview account, and says when nothing changed', async () => {
    expect(await run('unmark-preview', EMAIL)).toMatch(/^Nothing changed/)
    expect(await run('mark-preview', EMAIL)).toBe('Marked as a preview account')
    expect(await show()).toMatchObject({ preview: true })
    expect(await run('mark-preview', EMAIL)).toMatch(/^Nothing changed/)
    expect(await run('unmark-preview', EMAIL)).toBe('No longer a preview account')
    expect(await show()).toMatchObject({ preview: false })
  })

  it('shows and exports the entitlement, the preview mark and the subscription ids', async () => {
    expect(await show()).toEqual({
      entitlement: NO_ENTITLEMENT,
      preview: false,
      subscriptionIds: [],
    })
    withDatabase((db) => {
      const entitlements = new Entitlements(db)
      entitlements.markPreview('u1')
      for (const subscriptionId of ['sub_2', 'sub_1']) {
        entitlements.record({
          accountId: 'u1',
          cancelsAt: null,
          customerId: 'cus_1',
          endedAt: null,
          periodEnd: null,
          plan: 'monthly',
          refundedAt: null,
          status: 'active',
          subscriptionId,
        })
      }
    })
    const expected = {
      entitlement: { ...NO_ENTITLEMENT, plan: 'monthly', state: 'active' },
      preview: true,
      subscriptionIds: ['sub_1', 'sub_2'],
    }
    expect(await show()).toEqual(expected)
    expect(await show('export-account')).toMatchObject({
      ...expected,
      photosBlockedSince: null,
      subscriptions: [
        { customerId: 'cus_1', id: 'sub_1', plan: 'monthly', status: 'active' },
        { customerId: 'cus_1', id: 'sub_2' },
      ],
      user: { email: EMAIL },
    })
  })

  it('deletes an account', async () => {
    await run('grant-complimentary', EMAIL)
    expect(await run('delete-account', EMAIL)).toBe('Account deleted')
    await expect(run('show-entitlement', EMAIL)).rejects.toThrow('Account not found')
  })

  it('has Stripe cancel the subscription of the account it deletes', async () => {
    configureStripe()
    stripe = subscribe()
    expect(await run('delete-account', EMAIL)).toBe('Account deleted')
    expect(stripe.subscriptions.get('sub_1')?.closed).toBe(true)
    expect(listDeleted()).toEqual([{ user_id: 'u1' }])
  })

  it('deletes nothing when Stripe does not cancel, says so, and finishes the next time', async () => {
    configureStripe()
    stripe = subscribe()
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(stripe, 'cancelSubscription').mockRejectedValueOnce(new StripeFailure(500))
    await expect(run('delete-account', EMAIL)).rejects.toThrow(/^Nothing was deleted/)
    expect(String(log.mock.calls[0])).toContain('StripeFailure HTTP_500')
    expect(listDeleted()).toEqual([])
    expect(await show('export-account')).toMatchObject({
      entitlement: { state: 'active' },
      subscriptionIds: ['sub_1'],
      user: { email: EMAIL },
    })
    expect(await run('delete-account', EMAIL)).toBe('Account deleted')
  })

  it('exits with 1 when it refuses, as with no Stripe settings, and with 0 when it is done', async () => {
    subscribe()
    const print = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const fail = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { argv, exitCode } = process
    const start = async (command: string) => {
      vi.resetModules()
      process.exitCode = undefined
      process.argv = [
        argv[0]!,
        fileURLToPath(new URL('./accountCli.ts', import.meta.url)),
        command,
        EMAIL,
      ]
      await import('./accountCli.js')
      return process.exitCode
    }
    try {
      expect(await start('delete-account')).toBe(1)
      expect(String(fail.mock.calls.at(-1))).toMatch(/^Nothing was deleted/)
      expect(listDeleted()).toEqual([])
      withDatabase((db) => db.exec('UPDATE subscription SET closed = 1'))
      expect(await start('delete-account')).toBeUndefined()
      expect(print).toHaveBeenLastCalledWith('Account deleted')
    } finally {
      Object.assign(process, { argv, exitCode })
    }
  })

  describe('for photos', () => {
    const photosDirectory = () => join(directory, 'photos')
    /** What the server would answer to an upload, by an account that has not paid. */
    async function refusal() {
      const db = openDatabase(databasePath)
      try {
        const entitlements = new Entitlements(db)
        const store = createDirectoryObjectStore(photosDirectory())
        const photos = new Photos({ db, entitlements, images: new FakeImageProcessor(), store })
        return await photos.add('u1', new Uint8Array())
      } finally {
        db.close()
      }
    }

    function addPhotos(...ids: string[]) {
      mkdirSync(photosDirectory())
      withDatabase((db) => {
        new Photos({ db, entitlements: new Entitlements(db) })
        for (const id of ids) {
          db.prepare(
            `INSERT INTO own_photo (id, user_id, bytes, width, height, created_at)
             VALUES (?, 'u1', 1000, 2560, 1600, '2027-01-01T00:00:00.000Z')`,
          ).run(id)
          for (const end of ['webp', 'thumbnail.webp']) {
            writeFileSync(join(photosDirectory(), `${id}.${end}`), '')
          }
        }
      })
    }

    it('deletes them all, stops the account from adding, and lets it again', async () => {
      addPhotos('own-1', 'own-2')
      expect(await run('delete-photos', EMAIL)).toBe(
        'Photos deleted: 2. The account may add no more',
      )
      expect(readdirSync(photosDirectory())).toEqual([])
      expect(await show('export-account')).toMatchObject({ photos: [] })
      expect(await refusal()).toBe('blocked')
      expect(await run('delete-photos', EMAIL)).toMatch(/^Photos deleted: 0/)

      expect(await run('allow-photos', EMAIL)).toBe('The account may add photos again')
      expect(await refusal()).toBe('not_paid')
      expect(await run('allow-photos', EMAIL)).toMatch(/^Nothing changed/)
    })

    it('says that files are left, and takes them the next time', async () => {
      addPhotos('own-1')
      // A directory cannot be deleted as a file is.
      const stuck = join(photosDirectory(), 'own-1.webp')
      rmSync(stuck)
      mkdirSync(stuck)
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      expect(await run('delete-photos', EMAIL)).toMatch(
        /^Photos deleted: 1.*\nThe files of 1 deleted photos could not be deleted yet/,
      )
      rmSync(stuck, { recursive: true })
      expect(await run('delete-photos', EMAIL)).toBe(
        'Photos deleted: 0. The account may add no more',
      )
    })

    it('says that files are left when own photos are off', async () => {
      addPhotos('own-1')
      vi.stubEnv('NODE_ENV', 'production')
      vi.stubEnv('RESEND_API_KEY', 'made-up')
      vi.stubEnv('MAIL_FROM', 'made-up@example.com')
      vi.stubEnv('MAIL_REPLY_TO', 'made-up@example.com')
      expect(await run('delete-photos', EMAIL)).toContain('own photos are off')
    })

    it('exports what they are, and not what is in them', async () => {
      addPhotos('own-1')
      expect((await show('export-account')).photos).toEqual([
        {
          bytes: 1000,
          created: '2027-01-01T00:00:00.000Z',
          focus: { x: 50, y: 50 },
          height: 1600,
          id: 'own-1',
          width: 2560,
        },
      ])
    })

    it('go with the account', async () => {
      addPhotos('own-1')
      expect(await run('delete-account', EMAIL)).toBe('Account deleted')
      expect(readdirSync(photosDirectory())).toEqual([])
    })
  })

  it.each([
    'allow-photos',
    'delete-account',
    'delete-photos',
    'export-account',
    'grant-complimentary',
    'mark-preview',
    'revoke-complimentary',
    'show-entitlement',
    'unmark-preview',
  ])('%s needs an email, of an account that is there', async (command) => {
    await expect(run(command)).rejects.toThrow(/Usage:/)
    await expect(run(command, 'nobody@example.com')).rejects.toThrow('Account not found')
  })

  it('refuses a command it does not have', async () => {
    await expect(run('toString', EMAIL)).rejects.toThrow(/Usage:/)
  })
})
