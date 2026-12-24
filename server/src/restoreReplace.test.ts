import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { restoreDump } from './backups.js'
import { createDirectoryObjectStore, type ObjectStore } from './objectStore.js'

vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs/promises')>()
  return { ...original, copyFile: vi.fn(original.copyFile) }
})

const key = 'dumps/lander-20260131T031700Z.db.gz'
let databasePath: string
let directory: string
let store: ObjectStore

function names(path = databasePath): string[] {
  const db = new DatabaseSync(path)
  try {
    return (db.prepare('SELECT id FROM user ORDER BY id').all() as { id: string }[]).map(
      ({ id }) => id,
    )
  } finally {
    db.close()
  }
}

function makeDatabase(path: string, ids: string[]): DatabaseSync {
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL; CREATE TABLE user (id TEXT PRIMARY KEY)')
  for (const id of ids) db.prepare('INSERT INTO user VALUES (?)').run(id)
  return db
}

// The database as a killed server leaves it: the newest rows are only in the -wal file.
function stopUncleanly(ids: string[]): void {
  const running = join(directory, 'running.sqlite')
  const db = makeDatabase(running, ids)
  for (const suffix of ['', '-wal', '-shm']) cpSync(running + suffix, databasePath + suffix)
  db.close()
  rmSync(running)
}

const restore = (dumpKey = key) =>
  restoreDump(dumpKey, {
    liveDatabasePath: databasePath,
    objectStore: store,
    replace: true,
    targetPath: databasePath,
  })

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'lander-replace-'))
  databasePath = join(directory, 'live.sqlite')
  store = createDirectoryObjectStore(join(directory, 'objects'))
  const dumpPath = join(directory, 'dump.sqlite')
  makeDatabase(dumpPath, ['from-dump']).close()
  const { readFileSync } = await import('node:fs')
  await store.put(key, gzipSync(readFileSync(dumpPath)))
  rmSync(dumpPath)
})

afterEach(() => {
  rmSync(directory, { force: true, recursive: true })
})

describe('restoring over the live database', () => {
  it('does not bring back rows from the log of a server that was killed', async () => {
    stopUncleanly(['old-a', 'old-b'])
    expect(existsSync(`${databasePath}-wal`)).toBe(true)

    await restore()

    expect(names()).toEqual(['from-dump'])
    expect(readdirSync(directory).sort()).toEqual(['live.sqlite', 'objects'])
  })

  it.each(['-wal', '-shm', '-journal'])(
    'does not leave a %s file beside a database that cannot be read',
    async (suffix) => {
      writeFileSync(databasePath, 'not a database'.repeat(1000))
      writeFileSync(databasePath + suffix, 'left behind')

      await restore()

      expect(names()).toEqual(['from-dump'])
      expect(readdirSync(directory).sort()).toEqual(['live.sqlite', 'objects'])
    },
  )

  it('does not apply a log whose database is gone', async () => {
    stopUncleanly(['old-a'])
    rmSync(databasePath)

    await restore()

    expect(names()).toEqual(['from-dump'])
  })

  it('refuses while another connection has the database open', async () => {
    const running = makeDatabase(databasePath, ['old-a'])
    try {
      await expect(restore()).rejects.toThrow(/in use/)
      running.prepare('INSERT INTO user VALUES (?)').run('old-b')
    } finally {
      running.close()
    }

    expect(names()).toEqual(['old-a', 'old-b'])
    expect(readdirSync(directory).sort()).toEqual(['live.sqlite', 'objects'])
  })

  it('keeps the old database, its log included, when the dump is damaged', async () => {
    stopUncleanly(['old-a', 'old-b'])
    const damaged = 'dumps/lander-20260130T031700Z.db.gz'
    await store.put(damaged, gzipSync('not a database'.repeat(1000)))

    await expect(restore(damaged)).rejects.toThrow()

    expect(names()).toEqual(['old-a', 'old-b'])
  })

  it('checks the installed file and puts the old database back when it is damaged', async () => {
    stopUncleanly(['old-a', 'old-b'])
    vi.mocked(copyFile).mockImplementationOnce(async (_from, to) => {
      writeFileSync(String(to), 'damaged on the way'.repeat(1000))
    })

    await expect(restore()).rejects.toThrow()

    expect(names()).toEqual(['old-a', 'old-b'])
    expect(readdirSync(directory).sort()).toEqual(['live.sqlite', 'objects'])
  })
})
