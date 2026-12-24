import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { copyFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { restoreDump } from './backups.js'
import { createDirectoryObjectStore, type ObjectStore } from './objectStore.js'

vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs/promises')>()
  return { ...original, copyFile: vi.fn(original.copyFile), rm: vi.fn(original.rm) }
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

const restore = (dumpKey = key, serverStopped = false) =>
  restoreDump(dumpKey, {
    liveDatabasePath: databasePath,
    objectStore: store,
    replace: true,
    serverStopped,
    targetPath: databasePath,
  })

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'lander-replace-'))
  databasePath = join(directory, 'live.sqlite')
  store = createDirectoryObjectStore(join(directory, 'objects'))
  const dumpPath = join(directory, 'dump.sqlite')
  makeDatabase(dumpPath, ['from-dump']).close()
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

  // Damaged where the server has it open, with all of it in the file and none in the log.
  it.each([
    ['its header', 0],
    ['a later page', 4096],
  ])('refuses a database that is open elsewhere and damaged in %s', async (_part, offset) => {
    const running = makeDatabase(databasePath, ['old-a'])
    running.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    const damaged = readFileSync(databasePath).fill('x', offset, offset + 4000)
    writeFileSync(databasePath, damaged)
    const { ino } = statSync(databasePath)
    try {
      await expect(restore()).rejects.toThrow(/in use/)
    } finally {
      running.close()
    }

    expect(statSync(databasePath).ino).toBe(ino)
    expect(readFileSync(databasePath).equals(damaged)).toBe(true)
    expect(existsSync(`${databasePath}-journal`)).toBe(false)
    await expect(restore()).resolves.toMatchObject({ key })
    expect(names()).toEqual(['from-dump'])
  })

  it('needs to be told that the server is stopped when the database is empty', async () => {
    const running = makeDatabase(databasePath, ['old-a'])
    truncateSync(databasePath)
    try {
      await expect(restore()).rejects.toThrow(/cannot tell.*--server-stopped/i)
    } finally {
      running.close()
    }
    rmSync(databasePath)
    writeFileSync(databasePath, '')

    await restore(key, true)

    expect(names()).toEqual(['from-dump'])
  })

  it('gives an error it does not know, and touches nothing', async () => {
    makeDatabase(databasePath, ['old-a']).close()
    const before = readFileSync(databasePath)
    chmodSync(databasePath, 0o444)

    await expect(restore()).rejects.toMatchObject({ code: 'ERR_SQLITE_ERROR' })

    expect(readFileSync(databasePath).equals(before)).toBe(true)
  })

  it('puts the old logs back when the installed file is damaged', async () => {
    stopUncleanly(['old-a'])
    rmSync(databasePath)
    const log = readFileSync(`${databasePath}-wal`)
    vi.mocked(copyFile).mockImplementationOnce(async (_from, to) => {
      writeFileSync(String(to), 'damaged on the way'.repeat(1000))
    })

    await expect(restore()).rejects.toThrow()

    expect(readFileSync(`${databasePath}-wal`).equals(log)).toBe(true)
    expect(readdirSync(directory).sort()).toEqual(['live.sqlite-shm', 'live.sqlite-wal', 'objects'])
  })

  it('succeeds, and names the old copy, when only removing that copy fails', async () => {
    makeDatabase(databasePath, ['old-a']).close()
    const { rm: remove } =
      await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(rm).mockImplementation(async (path, options) => {
      if (String(path).includes('.old-')) throw new Error('not permitted')
      await remove(path, options)
    })
    let leftovers: string[]
    try {
      ;({ leftovers } = await restore())
    } finally {
      vi.mocked(rm).mockImplementation(remove)
    }

    expect(names()).toEqual(['from-dump'])
    expect(leftovers).toEqual([expect.stringMatching(/live\.sqlite\.old-[0-9a-f-]{36}$/)])
    expect(existsSync(leftovers[0]!)).toBe(true)

    // The next restore removes it.
    await expect(restore()).resolves.toMatchObject({ leftovers: [] })
    expect(readdirSync(directory).sort()).toEqual(['live.sqlite', 'objects'])
  })

  it('removes what an interrupted restore left, and nothing else', async () => {
    const id = randomUUID()
    for (const name of [`old-${id}`, `old-${id}-wal`, `restore-${id}`, 'older', 'old-mine']) {
      writeFileSync(`${databasePath}.${name}`, '')
    }

    await restore()

    expect(readdirSync(directory).sort()).toEqual([
      'live.sqlite',
      'live.sqlite.old-mine',
      'live.sqlite.older',
      'objects',
    ])
  })
})
