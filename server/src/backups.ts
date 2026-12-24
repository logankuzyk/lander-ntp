import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import {
  copyFile,
  link,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'

import { deleteExpiredCodes, deleteInactiveAccounts } from './accounts.js'
import { errorKind } from './errors.js'
import { sweepIcons } from './icons.js'
import type { ObjectStore } from './objectStore.js'
import type { ReviewerSettings } from './reviewers.js'

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)
const dumpPrefix = 'dumps/'
const deletedIdsKey = 'deleted-ids.json'
const retentionMs = 30 * 24 * 60 * 60 * 1000
const deletedIdPublicationChains = new WeakMap<ObjectStore, Promise<void>>()

export type DeletedAccount = { deletedAt: string; id: string }

export type BackupDependencies = {
  clock: { now: () => Date }
  databasePath: string
  db: DatabaseSync
  heartbeat?: (signal: AbortSignal) => Promise<void>
  heartbeatTimeoutMs?: number
  logger?: Pick<Console, 'error' | 'info'>
  objectStore: ObjectStore
  /** Their accounts are never deleted for being unused. */
  reviewers?: ReviewerSettings
}

function escapeSqlString(value: string): string {
  return value.replaceAll("'", "''")
}

function timestamp(date: Date): string {
  return date
    .toISOString()
    .replaceAll('-', '')
    .replaceAll(':', '')
    .replace(/\.\d{3}/, '')
}

function dateFromDumpKey(key: string): Date | undefined {
  const match = key.match(/^dumps\/lander-(\d{8}T\d{6}Z)\.db\.gz$/)
  if (!match?.[1]) return undefined
  const value = match[1]
  const isoDate = [
    value.slice(0, 4),
    '-',
    value.slice(4, 6),
    '-',
    value.slice(6, 8),
    'T',
    value.slice(9, 11),
    ':',
    value.slice(11, 13),
    ':',
    value.slice(13, 15),
    'Z',
  ].join('')
  const date = new Date(isoDate)
  return Number.isNaN(date.getTime()) ? undefined : date
}

function ensureDeletedAccountsTable(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS deleted_account (
    user_id TEXT PRIMARY KEY,
    deleted_at TEXT NOT NULL
  )`)
}

export async function publishDeletedIds(
  db: DatabaseSync,
  objectStore: ObjectStore,
  now: Date,
  signal?: AbortSignal,
): Promise<DeletedAccount[]> {
  const previous = deletedIdPublicationChains.get(objectStore) ?? Promise.resolve()
  let publishedRows: DeletedAccount[] = []
  const publication = previous
    .catch(() => undefined)
    .then(async () => {
      signal?.throwIfAborted()
      const cutoff = new Date(now.getTime() - retentionMs).toISOString()
      db.prepare('DELETE FROM deleted_account WHERE deleted_at < ?').run(cutoff)
      publishedRows = db
        .prepare(
          'SELECT user_id AS id, deleted_at AS deletedAt FROM deleted_account ORDER BY deleted_at',
        )
        .all() as DeletedAccount[]
      await objectStore.put(
        deletedIdsKey,
        new TextEncoder().encode(JSON.stringify(publishedRows)),
        signal,
      )
    })
  deletedIdPublicationChains.set(
    objectStore,
    publication.then(
      () => undefined,
      () => undefined,
    ),
  )
  await publication
  return publishedRows
}

export class Backups {
  private readonly db: DatabaseSync
  private readonly dependencies: BackupDependencies

  constructor(dependencies: BackupDependencies) {
    this.dependencies = dependencies
    this.db = dependencies.db
    ensureDeletedAccountsTable(this.db)
  }

  async ensureRecentDump(): Promise<string | undefined> {
    return (await this.hasRecentDump()) ? undefined : this.runNightly()
  }

  async hasRecentDump(now = this.dependencies.clock.now()): Promise<boolean> {
    const objects = await this.dependencies.objectStore.list(dumpPrefix)
    const newest = objects
      .map(({ key }) => dateFromDumpKey(key))
      .filter((date): date is Date => date !== undefined)
      .sort((left, right) => right.getTime() - left.getTime())[0]
    return newest !== undefined && now.getTime() - newest.getTime() <= 24 * 60 * 60 * 1000
  }

  async publishDeletedIds(): Promise<DeletedAccount[]> {
    return publishDeletedIds(this.db, this.dependencies.objectStore, this.dependencies.clock.now())
  }

  async runNightly(): Promise<string> {
    const { clock, db, heartbeat, logger = console, objectStore } = this.dependencies
    const now = clock.now()
    let temporaryDirectory: string | undefined
    try {
      deleteInactiveAccounts(db, now, this.dependencies.reviewers, (userId, error) => {
        logger.error('Inactive account deletion failed', userId, errorKind(error))
      })
      try {
        deleteExpiredCodes(db, now)
      } catch (error) {
        logger.error('Clearing unused sign-in codes failed', errorKind(error))
      }
      try {
        sweepIcons(db, now)
      } catch (error) {
        logger.error('Removing unused icons failed', errorKind(error))
      }
      await this.publishDeletedIds()
      temporaryDirectory = await mkdtemp(resolve(tmpdir(), 'lander-dump-'))
      const copyPath = resolve(temporaryDirectory, 'snapshot.sqlite')
      db.exec(`VACUUM INTO '${escapeSqlString(copyPath)}'`)
      const bytes = await readFile(copyPath)
      const key = `${dumpPrefix}lander-${timestamp(now)}.db.gz`
      await objectStore.put(key, await gzipAsync(bytes))
      await this.prune(now)
      if (heartbeat) {
        try {
          await heartbeat(AbortSignal.timeout(this.dependencies.heartbeatTimeoutMs ?? 10_000))
        } catch (error) {
          logger.error('Nightly backup completed but heartbeat failed', errorKind(error))
        }
      }
      logger.info(`Nightly database dump uploaded: ${key}`)
      return key
    } catch (error) {
      logger.error('Nightly database dump failed', errorKind(error))
      throw error
    } finally {
      if (temporaryDirectory) await rm(temporaryDirectory, { force: true, recursive: true })
    }
  }

  private async prune(now: Date): Promise<void> {
    const cutoff = now.getTime() - retentionMs
    const objects = await this.dependencies.objectStore.list(dumpPrefix)
    await Promise.all(
      objects
        .filter(({ key }) => {
          const date = dateFromDumpKey(key)
          return date !== undefined && date.getTime() < cutoff
        })
        .map(({ key }) => this.dependencies.objectStore.delete(key)),
    )
  }
}

export type RestoreOptions = {
  liveDatabasePath: string
  objectStore: ObjectStore
  replace?: boolean
  // The owner's word for it, for when the database cannot show whether it is open.
  serverStopped?: boolean
  targetPath: string
}

export type RestoreResult = {
  deletedAccounts: number
  integrity: 'ok'
  key: string
  // Copies of the database that could not be removed.
  leftovers: string[]
}

function parseDeletedAccounts(data: Uint8Array | undefined): DeletedAccount[] {
  if (!data) return []
  const value: unknown = JSON.parse(new TextDecoder().decode(data))
  if (!Array.isArray(value)) throw new Error('Deleted ids object must contain an array')
  return value.map((item: unknown) => {
    if (
      typeof item !== 'object' ||
      item === null ||
      typeof (item as Record<string, unknown>).id !== 'string' ||
      typeof (item as Record<string, unknown>).deletedAt !== 'string'
    ) {
      throw new Error('Deleted ids object has an invalid entry')
    }
    return {
      deletedAt: (item as Record<string, string>).deletedAt,
      id: (item as Record<string, string>).id,
    }
  })
}

function checkDatabase(db: DatabaseSync): void {
  const result = db.prepare('PRAGMA integrity_check').get() as { integrity_check?: string }
  if (result.integrity_check !== 'ok') {
    throw new Error('Restored database failed integrity_check')
  }
  const userTable = db
    .prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'user'")
    .get()
  if (!userTable) throw new Error('Restored database does not contain the user table')
}

const logSuffixes = ['-wal', '-shm', '-journal']

// Leaving WAL mode writes the log of an unclean stop into the old database and removes the log. It
// needs every other connection closed, and the server keeps its own open for as long as it runs.
// Answers false when the database is too damaged for that.
function leaveWalMode(path: string): boolean {
  const sqliteBusy = 5
  const sqliteCorrupt = 11
  const sqliteNotADatabase = 26
  const db = new DatabaseSync(path)
  try {
    db.prepare('PRAGMA journal_mode = DELETE').get()
    return true
  } catch (error) {
    // The low byte is the kind of error, the rest says more about it.
    const code = ((error as { errcode?: number }).errcode ?? 0) & 0xff
    if (code === sqliteBusy) {
      throw new Error('The database is in use. Stop the server, then restore again', {
        cause: error,
      })
    }
    if (code === sqliteCorrupt || code === sqliteNotADatabase) return false
    throw error
  } finally {
    db.close()
  }
}

async function settleOldDatabase(path: string, serverStopped: boolean): Promise<void> {
  if ((await stat(path)).size === 0 && !serverStopped) {
    throw new Error(
      'The database is empty, so the restore cannot tell whether the server has it open. ' +
        'Stop the server, then restore again with --server-stopped',
    )
  }
  if (leaveWalMode(path)) return
  // SQLite reads a damaged header before it looks for other connections. A rollback journal turns
  // that round: it needs the database to itself first. This one holds nothing to roll back.
  const journal = `${path}-journal`
  if (existsSync(journal)) return
  await writeFile(journal, 'x')
  try {
    leaveWalMode(path)
  } finally {
    await rm(journal, { force: true })
  }
}

// What an interrupted restore left beside a database: a copy of the old one, or of the new one.
export async function restoreLeftovers(path: string): Promise<string[]> {
  const directory = dirname(path)
  if (!existsSync(directory)) return []
  const prefix = `${basename(path)}.`
  return (await readdir(directory))
    .filter(
      (name) =>
        name.startsWith(prefix) &&
        /^(old|restore)-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}(-wal|-shm|-journal)?$/.test(
          name.slice(prefix.length),
        ),
    )
    .sort()
    .map((name) => resolve(directory, name))
}

async function removeLeftovers(path: string): Promise<string[]> {
  for (const leftover of await restoreLeftovers(path)) {
    await rm(leftover, { force: true }).catch(() => undefined)
  }
  return restoreLeftovers(path)
}

// Puts the restored file in place of the old one, and the old one back if the result is not good.
// SQLite applies any log it finds beside a database, so none of the old ones may stay. Answers with
// the old copies it could not remove, which is no reason to call the restore a failure.
async function installDatabase(
  source: string,
  destination: string,
  serverStopped: boolean,
): Promise<string[]> {
  await mkdir(dirname(destination), { recursive: true })
  const id = randomUUID()
  const stagedPath = `${destination}.restore-${id}`
  const oldPath = `${destination}.old-${id}`
  const moveLogs = async (from: string, to: string) => {
    for (const suffix of logSuffixes) {
      if (existsSync(from + suffix)) await rename(from + suffix, to + suffix)
    }
  }
  try {
    await copyFile(source, stagedPath)
    const staged = await open(stagedPath, 'r+')
    try {
      await staged.sync()
    } finally {
      await staged.close()
    }
    const hadDatabase = existsSync(destination)
    if (hadDatabase) {
      await settleOldDatabase(destination, serverStopped)
      await link(destination, oldPath)
    }
    try {
      await moveLogs(destination, oldPath)
      await rename(stagedPath, destination)
      const db = new DatabaseSync(destination)
      try {
        checkDatabase(db)
      } finally {
        db.close()
      }
    } catch (error) {
      if (hadDatabase) await rename(oldPath, destination)
      else await rm(destination, { force: true })
      await moveLogs(oldPath, destination)
      await rm(oldPath, { force: true }).catch(() => undefined)
      throw error
    }
  } catch (error) {
    await rm(stagedPath, { force: true }).catch(() => undefined)
    throw error
  }
  return removeLeftovers(destination)
}

export async function restoreDump(key: string, options: RestoreOptions): Promise<RestoreResult> {
  const {
    liveDatabasePath,
    objectStore,
    replace = false,
    serverStopped = false,
    targetPath,
  } = options
  const destination = resolve(targetPath)
  if (!replace && destination === resolve(liveDatabasePath)) {
    throw new Error('Refusing to overwrite the live database without --replace')
  }
  let selectedKey = key
  if (key === 'latest') {
    const dumps = (await objectStore.list(dumpPrefix))
      .filter(({ key: candidate }) => dateFromDumpKey(candidate) !== undefined)
      .sort((left, right) => right.key.localeCompare(left.key))
    if (!dumps[0]) throw new Error('No database dumps are available')
    selectedKey = dumps[0].key
  }
  const compressed = await objectStore.get(selectedKey)
  if (!compressed) throw new Error(`Database dump not found: ${selectedKey}`)

  const temporaryDirectory = await mkdtemp(resolve(tmpdir(), 'lander-restore-'))
  const temporaryDatabase = resolve(temporaryDirectory, 'restored.sqlite')
  const leftovers: string[] = []
  try {
    await writeFile(temporaryDatabase, await gunzipAsync(compressed))
    const db = new DatabaseSync(temporaryDatabase)
    let deletedAccounts = 0
    try {
      checkDatabase(db)
      db.exec('PRAGMA foreign_keys = ON')
      ensureDeletedAccountsTable(db)
      const storedDeleted = db
        .prepare('SELECT user_id AS id, deleted_at AS deletedAt FROM deleted_account')
        .all() as DeletedAccount[]
      const allDeleted = new Map(storedDeleted.map((record) => [record.id, record]))
      for (const record of parseDeletedAccounts(await objectStore.get(deletedIdsKey))) {
        allDeleted.set(record.id, record)
      }
      const deletedIds = [...allDeleted.values()]
      const deleteUser = db.prepare('DELETE FROM "user" WHERE id = ?')
      const saveDeletion = db.prepare(
        `INSERT INTO deleted_account (user_id, deleted_at) VALUES (?, ?)
         ON CONFLICT(user_id) DO UPDATE SET deleted_at = excluded.deleted_at`,
      )
      for (const { deletedAt, id } of deletedIds) {
        deletedAccounts += Number(deleteUser.run(id).changes)
        saveDeletion.run(id, deletedAt)
      }
    } finally {
      db.close()
    }

    leftovers.push(...(await installDatabase(temporaryDatabase, destination, serverStopped)))
    return { deletedAccounts, integrity: 'ok', key: selectedKey, leftovers }
  } finally {
    await rm(temporaryDirectory, { force: true, recursive: true }).catch(() => {
      leftovers.push(temporaryDirectory)
    })
  }
}
