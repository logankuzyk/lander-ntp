import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { NO_ENTITLEMENT } from '@/billing/shared/entitlement.js'

import { runAccountCommand } from './accountCli.js'
import { openDatabase } from './database.js'
import { Devices } from './devices.js'
import { Entitlements } from './entitlements.js'
import { SettingsStore } from './settingsStore.js'

const EMAIL = 'person@example.com'
const complimentary = { ...NO_ENTITLEMENT, plan: 'complimentary', state: 'active' }
let directory: string
let databasePath: string

/** Runs one command, and gives what it printed. */
async function run(...args: string[]): Promise<string> {
  const print = vi.spyOn(console, 'info').mockImplementation(() => undefined)
  await runAccountCommand(args)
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

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'lander-account-'))
  databasePath = join(directory, 'lander.sqlite')
  vi.stubEnv('AUTH_SECRET', 'a'.repeat(32))
  vi.stubEnv('DATABASE_PATH', databasePath)
  vi.stubEnv('OBJECT_STORE_DIR', join(directory, 'objects'))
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
    expect(await show('export-account')).toMatchObject({ ...expected, user: { email: EMAIL } })
  })

  it('deletes an account', async () => {
    await run('grant-complimentary', EMAIL)
    expect(await run('delete-account', EMAIL)).toBe('Account deleted')
    await expect(run('show-entitlement', EMAIL)).rejects.toThrow('Account not found')
  })

  it.each([
    'delete-account',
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
