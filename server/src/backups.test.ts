import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { gunzipSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Backups, publishDeletedIds, restoreDump } from './backups.js'
import { createDirectoryObjectStore } from './objectStore.js'
import { SettingsStore } from './settingsStore.js'

const directories: string[] = []
const databases: DatabaseSync[] = []

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'lander-backup-'))
  directories.push(directory)
  const databasePath = join(directory, 'live.sqlite')
  const userId = randomUUID()
  const db = new DatabaseSync(databasePath)
  databases.push(db)
  db.exec('PRAGMA foreign_keys = ON')
  db.exec(
    `CREATE TABLE example (value TEXT);
     INSERT INTO example VALUES ('kept');
     CREATE TABLE user (id TEXT PRIMARY KEY);
     CREATE TABLE verification (id TEXT PRIMARY KEY, expiresAt TEXT);
     CREATE TABLE settings (
       user_id TEXT REFERENCES user(id) ON DELETE CASCADE,
       value TEXT NOT NULL
     )`,
  )
  db.prepare('INSERT INTO user VALUES (?)').run(userId)
  db.prepare('INSERT INTO settings VALUES (?, ?)').run(userId, '{"theme":"dark"}')
  const store = createDirectoryObjectStore(join(directory, 'objects'))
  const now = new Date('2026-01-31T03:17:00.000Z')
  const backups = new Backups({
    clock: { now: () => now },
    databasePath,
    db,
    objectStore: store,
  })
  return {
    backups,
    databasePath,
    db,
    directory,
    store,
    userId,
  }
}

/** The rest of what the nightly maintenance looks at, for the fixture's one account. */
const ACCOUNT_TABLES = `
  ALTER TABLE user ADD COLUMN email TEXT;
  ALTER TABLE user ADD COLUMN createdAt TEXT;
  CREATE TABLE session (id TEXT PRIMARY KEY, userId TEXT, updatedAt TEXT);
`

afterEach(() => {
  for (const db of databases.splice(0)) {
    if (db.isOpen) db.close()
  }
  for (const directory of directories.splice(0)) rmSync(directory, { force: true, recursive: true })
  vi.restoreAllMocks()
})

describe('Backups', () => {
  it('writes a compressed consistent database copy that passes SQLite integrity_check', async () => {
    const { backups, store } = fixture()

    const key = await backups.runNightly()
    const compressed = await store.get(key)

    expect(key).toBe('dumps/lander-20260131T031700Z.db.gz')
    expect(compressed).toBeDefined()
    const { gunzipSync } = await import('node:zlib')
    const { mkdtempSync: mkdtemp, writeFileSync } = await import('node:fs')
    const copyDir = mkdtemp(join(tmpdir(), 'lander-check-'))
    directories.push(copyDir)
    const copyPath = join(copyDir, 'copy.sqlite')
    writeFileSync(copyPath, gunzipSync(compressed!))
    const verified = new DatabaseSync(copyPath)
    expect(verified.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
    expect(verified.prepare('SELECT value FROM example').get()).toEqual({ value: 'kept' })
    expect(verified.prepare('SELECT value FROM settings').get()).toEqual({
      value: '{"theme":"dark"}',
    })
    verified.close()
  })

  it('keeps a 30-day dump, prunes a 31-day dump, and pings heartbeat only after success', async () => {
    const { store } = fixture()
    const ping = vi.fn(async () => undefined)
    const oldDb = new DatabaseSync(':memory:')
    databases.push(oldDb)
    oldDb.exec('CREATE TABLE user (id TEXT PRIMARY KEY)')
    const old = new Backups({
      clock: { now: () => new Date('2026-01-31T03:17:00.000Z') },
      databasePath: ':memory:',
      db: oldDb,
      heartbeat: ping,
      objectStore: store,
    })
    const { gzipSync } = await import('node:zlib')
    await store.put('dumps/lander-20260101T031700Z.db.gz', gzipSync(Buffer.from('dump')))
    await store.put('dumps/lander-20251231T031700Z.db.gz', gzipSync(Buffer.from('dump')))

    await old.runNightly()
    expect(await store.get('dumps/lander-20260101T031700Z.db.gz')).toBeDefined()
    expect(await store.get('dumps/lander-20251231T031700Z.db.gz')).toBeUndefined()
    expect(ping).toHaveBeenCalledTimes(1)
  })

  it('logs an upload failure and does not ping heartbeat', async () => {
    const { databasePath, db, store } = fixture()
    const ping = vi.fn(async () => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const failing = new Backups({
      clock: { now: () => new Date('2026-01-31T03:17:00.000Z') },
      databasePath,
      db,
      heartbeat: ping,
      objectStore: {
        ...store,
        put: async () => {
          throw new Error('upload failed')
        },
      },
    })

    await expect(failing.runNightly()).rejects.toThrow('upload failed')
    expect(error).toHaveBeenCalled()
    expect(ping).not.toHaveBeenCalled()
  })

  it('continues the nightly dump and heartbeat when one inactive account cannot be deleted', async () => {
    const { databasePath, db, store, userId } = fixture()
    db.exec(`
      ALTER TABLE user ADD COLUMN email TEXT;
      ALTER TABLE user ADD COLUMN createdAt TEXT;
      ALTER TABLE verification ADD COLUMN identifier TEXT;
      CREATE TABLE session (id TEXT PRIMARY KEY, userId TEXT REFERENCES user(id) ON DELETE CASCADE, updatedAt TEXT);
      CREATE TABLE account (id TEXT PRIMARY KEY, userId TEXT REFERENCES user(id) ON DELETE CASCADE);
      CREATE TABLE settings_account (user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE, last_used_at INTEGER);
      CREATE TABLE settings_item (user_id TEXT REFERENCES user(id) ON DELETE CASCADE, item TEXT);
      INSERT INTO user (id, email, createdAt) VALUES ('broken', 'broken@example.test', '2024-01-01T00:00:00.000Z');
      INSERT INTO user (id, email, createdAt) VALUES ('healthy', 'healthy@example.test', '2024-01-01T00:00:00.000Z');
      INSERT INTO settings_account VALUES ('broken', 1);
      INSERT INTO settings_account VALUES ('healthy', 1);
      CREATE TRIGGER refuse_broken_delete BEFORE DELETE ON user WHEN OLD.id = 'broken'
      BEGIN SELECT RAISE(ABORT, 'simulated delete failure'); END;
    `)
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const heartbeat = vi.fn(async () => undefined)
    const resilient = new Backups({
      clock: { now: () => new Date('2026-01-31T03:17:00.000Z') },
      databasePath,
      db,
      heartbeat,
      objectStore: store,
    })

    await expect(resilient.runNightly()).resolves.toBe('dumps/lander-20260131T031700Z.db.gz')

    expect(
      (db.prepare('SELECT id FROM user ORDER BY id').all() as { id: string }[])
        .map(({ id }) => id)
        .sort(),
    ).toEqual([userId, 'broken'].sort())
    expect(await store.get('dumps/lander-20260131T031700Z.db.gz')).toBeDefined()
    const deletedIds = await store.get('deleted-ids.json')
    expect(JSON.parse(new TextDecoder().decode(deletedIds))).toEqual([
      { deletedAt: '2026-01-31T03:17:00.000Z', id: 'healthy' },
    ])
    expect(heartbeat).toHaveBeenCalledOnce()
    expect(errorLog).toHaveBeenCalledWith(
      'Inactive account deletion failed',
      'broken',
      'Error ERR_SQLITE_ERROR 1811',
    )
  })

  it('serializes deleted-id publications so an older write cannot win last', async () => {
    const { db } = fixture()
    db.prepare('INSERT INTO deleted_account (user_id, deleted_at) VALUES (?, ?)').run(
      'first',
      '2026-01-01T00:00:00.000Z',
    )
    let releaseFirst: (() => void) | undefined
    let startedFirst: (() => void) | undefined
    const firstStarted = new Promise<void>((resolve) => {
      startedFirst = resolve
    })
    let calls = 0
    let stored = ''
    const objectStore = {
      delete: async () => undefined,
      get: async () => undefined,
      list: async () => [],
      put: async (_key: string, value: Uint8Array) => {
        calls += 1
        if (calls === 1) {
          startedFirst?.()
          await new Promise<void>((resolve) => {
            releaseFirst = resolve
          })
        }
        stored = new TextDecoder().decode(value)
      },
    }

    const olderPublish = publishDeletedIds(db, objectStore, new Date('2026-01-02T00:00:00.000Z'))
    await firstStarted
    db.prepare('INSERT INTO deleted_account (user_id, deleted_at) VALUES (?, ?)').run(
      'second',
      '2026-01-02T00:00:00.000Z',
    )
    const newerPublish = publishDeletedIds(db, objectStore, new Date('2026-01-03T00:00:00.000Z'))
    await Promise.resolve()
    releaseFirst?.()
    await Promise.all([olderPublish, newerPublish])

    expect(JSON.parse(stored)).toEqual([
      { deletedAt: '2026-01-01T00:00:00.000Z', id: 'first' },
      { deletedAt: '2026-01-02T00:00:00.000Z', id: 'second' },
    ])
  })

  it('removes deleted users during restore and keeps the external deleted-ids list', async () => {
    const { backups, databasePath, db, directory, store, userId } = fixture()
    const oldDump = await backups.runNightly()

    db.prepare('INSERT INTO deleted_account (user_id, deleted_at) VALUES (?, ?)').run(
      userId,
      '2026-02-01T00:00:00.000Z',
    )
    await backups.publishDeletedIds()
    const targetPath = join(directory, 'restore.sqlite')
    const result = await restoreDump(oldDump, {
      liveDatabasePath: databasePath,
      objectStore: store,
      targetPath,
    })

    const restored = new DatabaseSync(targetPath)
    expect(restored.prepare('SELECT id FROM user').all()).toEqual([])
    expect(restored.prepare('SELECT user_id FROM settings').all()).toEqual([])
    expect(restored.prepare('SELECT user_id, deleted_at FROM deleted_account').all()).toEqual([
      { deleted_at: '2026-02-01T00:00:00.000Z', user_id: userId },
    ])
    expect(restored.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
    restored.close()
    const deletedIds = await store.get('deleted-ids.json')
    expect(JSON.parse(new TextDecoder().decode(deletedIds))).toEqual([
      { deletedAt: '2026-02-01T00:00:00.000Z', id: userId },
    ])
    expect(result.deletedAccounts).toBe(1)
  })

  it('keeps a background, favourites and icons, and drops an unused icon first', async () => {
    const { databasePath, db, directory, store: objectStore, userId } = fixture()
    db.exec(ACCOUNT_TABLES)
    let now = new Date('2026-01-23T03:17:00.000Z')
    const clock = { now: () => now }
    const store = new SettingsStore(db, clock)
    store.touch(userId, now)
    const icon = { data: 'data:image/webp;base64,YQ==', v: 1 }
    store.put(userId, 'background', { colour: '#123456', kind: 'colour', v: 1 })
    store.put(userId, 'favourites', { ids: ['a'], v: 1 })
    store.put(userId, 'icon:named000', icon)
    store.put(userId, 'icon:unnamed0', icon)
    store.put(userId, 'layout', { v: 2, widgets: ['named000'] })
    now = new Date('2026-01-31T03:17:00.000Z')
    await new Backups({ clock, databasePath, db, objectStore }).runNightly()

    const targetPath = join(directory, 'with-icons.sqlite')
    await restoreDump('latest', { liveDatabasePath: databasePath, objectStore, targetPath })
    const restored = new DatabaseSync(targetPath)
    databases.push(restored)
    const { icons, items, rev } = new SettingsStore(restored, clock).get(userId)
    expect(icons).toEqual(['icon:named000'])
    expect(items).toMatchObject({
      background: { value: { colour: '#123456', kind: 'colour', v: 1 } },
      favourites: { value: { ids: ['a'], v: 1 } },
    })
    expect(rev).toBe(6)
  })

  it('makes the dump when the unused icons cannot be removed', async () => {
    const { backups, db, store, userId } = fixture()
    db.exec(ACCOUNT_TABLES)
    const settings = new SettingsStore(db, { now: () => new Date('2026-01-01T00:00:00.000Z') })
    settings.touch(userId, new Date('2026-01-01T00:00:00.000Z'))
    settings.put(userId, 'icon:unnamed0', { data: 'data:image/webp;base64,YQ==', v: 1 })
    db.exec(`CREATE TRIGGER refuse BEFORE DELETE ON settings_icon
      BEGIN SELECT RAISE(ABORT, 'simulated'); END`)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await store.get(await backups.runNightly())).toBeDefined()
    expect(error).toHaveBeenCalledWith(
      'Removing unused icons failed',
      'Error ERR_SQLITE_ERROR 1811',
    )
  })

  it('refuses to replace the configured live database without explicit replace', async () => {
    const { backups, databasePath, store } = fixture()
    const key = await backups.runNightly()

    await expect(
      restoreDump(key, {
        liveDatabasePath: databasePath,
        objectStore: store,
        targetPath: databasePath,
      }),
    ).rejects.toThrow(/--replace/)
  })

  it('makes a missed night up at startup when no recent dump is present', async () => {
    const { backups, store } = fixture()
    await expect(backups.ensureRecentDump()).resolves.toBe('dumps/lander-20260131T031700Z.db.gz')
    await expect(backups.ensureRecentDump()).resolves.toBeUndefined()
    expect((await store.list('dumps/')).map(({ key }) => key)).toHaveLength(1)
  })

  it('does not replace a dump that is exactly 24 hours old', async () => {
    const { backups, store } = fixture()
    await store.put('dumps/lander-20260130T031700Z.db.gz', new Uint8Array([1]))

    await expect(backups.ensureRecentDump()).resolves.toBeUndefined()
    expect((await store.list('dumps/')).map(({ key }) => key)).toEqual([
      'dumps/lander-20260130T031700Z.db.gz',
    ])
  })

  it('aborts a heartbeat that stalls so the nightly run can finish', async () => {
    const { databasePath, db, store } = fixture()
    let heartbeatAborted = false
    const backups = new Backups({
      clock: { now: () => new Date('2026-01-31T03:17:00.000Z') },
      databasePath,
      db,
      heartbeat: (signal) =>
        new Promise<void>((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => {
              heartbeatAborted = true
              reject(signal.reason)
            },
            { once: true },
          )
        }),
      heartbeatTimeoutMs: 10,
      objectStore: store,
    })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await expect(backups.runNightly()).resolves.toBe('dumps/lander-20260131T031700Z.db.gz')
    expect(heartbeatAborted).toBe(true)
    expect(error).toHaveBeenCalledWith(
      'Nightly backup completed but heartbeat failed',
      'TimeoutError',
    )
  })

  it('prunes deleted ids after 30 days and keeps ids at the 30-day boundary', async () => {
    const { backups, db, store } = fixture()
    db.exec(
      `INSERT INTO deleted_account (user_id, deleted_at)
       VALUES ('expired-id', '2026-01-01T03:16:00.000Z'), ('kept-id', '2026-01-01T03:17:00.000Z')`,
    )

    const deleted = await backups.publishDeletedIds()

    expect(deleted).toEqual([{ deletedAt: '2026-01-01T03:17:00.000Z', id: 'kept-id' }])
    expect(await store.get('deleted-ids.json')).toEqual(
      new TextEncoder().encode('[{"id":"kept-id","deletedAt":"2026-01-01T03:17:00.000Z"}]'),
    )
  })

  it('clears the sign-in codes nobody used before it dumps the database', async () => {
    const { backups, db, directory, store } = fixture()
    db.exec(`INSERT INTO verification VALUES
      ('unused', '2026-01-31T03:16:59.000Z'), ('waiting', '2026-01-31T03:20:00.000Z')`)
    const key = await backups.runNightly()

    const dump = join(directory, 'dump.sqlite')
    writeFileSync(dump, gunzipSync((await store.get(key))!))
    const copy = new DatabaseSync(dump)
    databases.push(copy)
    expect(copy.prepare('SELECT id FROM verification').all()).toEqual([{ id: 'waiting' }])
  })

  it('logs why a dump failed without an address, a message or a stack', async () => {
    const { databasePath, db, store } = fixture()
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const cause = Object.assign(new Error('connect ECONNREFUSED 203.0.113.9:443'), {
      address: '203.0.113.9',
      code: 'ECONNREFUSED',
    })
    const failing = new Backups({
      clock: { now: () => new Date('2026-01-31T03:17:00.000Z') },
      databasePath,
      db,
      objectStore: {
        ...store,
        put: async () => {
          throw new TypeError('fetch failed', { cause })
        },
      },
    })

    await expect(failing.runNightly()).rejects.toThrow()

    expect(error.mock.calls).toEqual([['Nightly database dump failed', 'TypeError ECONNREFUSED']])
  })
})
