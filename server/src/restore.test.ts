import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import { deleteAccount } from './accounts.js'
import { Backups } from './backups.js'
import { openDatabase } from './database.js'
import { Entitlements } from './entitlements.js'
import { createDirectoryObjectStore } from './objectStore.js'
import { describeRestore, runRestore } from './restore.js'

describe('restore CLI', () => {
  it('requires a key and destination before accessing storage', async () => {
    await expect(runRestore([])).rejects.toThrow(/Usage:/)
    await expect(runRestore(['latest', '--to'])).rejects.toThrow(/Usage:/)
  })

  it('says that the restore worked when an old copy stayed, and what is in it', () => {
    const result = { deletedAccounts: 1, integrity: 'ok', key: 'dumps/a.db.gz' } as const

    expect(describeRestore({ ...result, leftovers: [] })).toEqual([
      'Restored dumps/a.db.gz; integrity_check=ok; deleted accounts removed=1',
    ])
    const lines = describeRestore({ ...result, leftovers: ['/data/lander.sqlite.old-1'] })
    expect(lines[0]).toMatch(/^Restored/)
    expect(lines[1]).toMatch(/new database is in place.*\/data\/lander\.sqlite\.old-1/)
    expect(lines[1]).toMatch(/deleted accounts/)
  })

  it('deletes again who is on the list, with no Stripe settings and no network', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'lander-restore-'))
    const databasePath = join(directory, 'live.sqlite')
    const targetPath = join(directory, 'restored.sqlite')
    const objects = join(directory, 'objects')
    for (const name of Object.keys(process.env)) {
      if (/^(AUTH|R2|STRIPE)_/.test(name)) vi.stubEnv(name, undefined)
    }
    vi.stubEnv('DATABASE_PATH', databasePath)
    vi.stubEnv('OBJECT_STORE_DIR', objects)
    vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    try {
      const clock = { now: () => new Date() }
      const db = openDatabase(databasePath)
      db.exec(`
        CREATE TABLE user (id TEXT PRIMARY KEY, email TEXT NOT NULL);
        CREATE TABLE verification (id TEXT PRIMARY KEY, identifier TEXT);
        INSERT INTO user VALUES ('u1', 'person@example.com'), ('u2', 'other@example.com');
      `)
      for (const accountId of ['u1', 'u2']) {
        new Entitlements(db).record({
          accountId,
          cancelsAt: null,
          customerId: 'cus_1',
          endedAt: null,
          periodEnd: null,
          plan: 'monthly',
          refundedAt: null,
          status: 'active',
          subscriptionId: `sub_${accountId}`,
        })
      }
      const objectStore = createDirectoryObjectStore(objects)
      const backups = new Backups({ clock, databasePath, db, objectStore })
      await backups.runNightly()
      deleteAccount(db, 'u1', clock.now())
      await backups.publishDeletedIds()
      db.close()

      await runRestore(['latest', '--to', targetPath])
      const restored = openDatabase(targetPath)
      const users = restored.prepare('SELECT id FROM user').all()
      const subscriptions = restored.prepare('SELECT id FROM subscription').all()
      restored.close()
      expect(users).toEqual([{ id: 'u2' }])
      expect(subscriptions).toEqual([{ id: 'sub_u2' }])
      expect(fetch).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
      rmSync(directory, { force: true, recursive: true })
    }
  })
})
