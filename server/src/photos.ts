import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

import { PAID } from '@/billing/shared/plans.js'

import { orAborted } from './abort.js'
import type { PhotosConfig } from './config.js'
import { runMigrations } from './database.js'
import type { Entitlements } from './entitlements.js'
import { errorKind } from './errors.js'
import type { ConvertedPhoto, ImageProcessor, ImageRefusal } from './images.js'
import { createDirectoryObjectStore, createR2ObjectStore, type ObjectStore } from './objectStore.js'

/** A photo a person uploaded. `bytes` is of both files together, and `focus` is in percent. */
export type OwnPhoto = {
  bytes: number
  created: string
  focus: { x: number; y: number }
  height: number
  id: string
  /** What the device called its upload, so that it finds a photo whose answer was lost. */
  upload?: string
  width: number
}

export type PhotoSize = 'photo' | 'thumbnail'

type AccountRefusal = 'blocked' | 'not_paid' | 'too_many_photos'

/** Why a photo was not added. */
export type AddRefusal = 'photos_unavailable' | 'storage_full' | AccountRefusal | ImageRefusal

export type PhotosDependencies = {
  clock?: { now: () => Date }
  db: DatabaseSync
  entitlements: Entitlements
  /** Left out by the account tools, which add none. */
  images?: ImageProcessor
  /** How long one request may wait for files to go. */
  removeWithinMs?: number
  /** Left out when own photos are off. Never the store of the backups. */
  store?: ObjectStore
  /** Of all accounts together. */
  totalBytes?: number
}

type PhotoRow = {
  bytes: number
  created_at: string
  focus_x: number
  focus_y: number
  height: number
  id: string
  upload: string | null
  width: number
}

const contentType = 'image/webp'
/** Far longer than an upload can take once its picture is converted. */
const uploadMs = 60 * 60 * 1000
const batchSize = 10

const fileKeys = (id: string): Record<PhotoSize, string> => ({
  photo: `${id}.webp`,
  thumbnail: `${id}.thumbnail.webp`,
})

/** Of a file that is one of ours, with the photo's id. */
const filePattern = /^(own-[0-9a-f-]{36})(?:\.thumbnail)?\.webp$/

/** Where the settings say that the files are, or undefined when own photos are off. */
export function createPhotoStore(config: PhotosConfig | undefined): ObjectStore | undefined {
  if (!config) return undefined
  return 'r2' in config
    ? createR2ObjectStore(config.r2)
    : createDirectoryObjectStore(config.directory)
}

/**
 * The photos people uploaded. A row is written after its files and removed before them, so that none
 * is ever without. `own_photo_file` has the photos whose files are there, or may be, and that have no
 * row: those of an upload under way, and those that are left to delete.
 */
export class Photos {
  readonly isOn: boolean
  private readonly clock: { now: () => Date }
  private readonly db: DatabaseSync

  constructor(private readonly dependencies: PhotosDependencies) {
    this.clock = dependencies.clock ?? { now: () => new Date() }
    this.db = dependencies.db
    this.isOn = dependencies.store !== undefined
    runMigrations(this.db, [
      {
        id: 6,
        up: (database) => {
          // The trigger also runs when the account's rows go with it, whoever deletes the account.
          database.exec(`
            CREATE TABLE own_photo (
              seq INTEGER PRIMARY KEY,
              id TEXT NOT NULL UNIQUE,
              user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
              bytes INTEGER NOT NULL,
              width INTEGER NOT NULL,
              height INTEGER NOT NULL,
              focus_x REAL NOT NULL DEFAULT 50,
              focus_y REAL NOT NULL DEFAULT 50,
              created_at TEXT NOT NULL
            );
            CREATE INDEX own_photo_user ON own_photo (user_id);
            CREATE TABLE own_photo_block (
              user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
              created_at TEXT NOT NULL
            );
            CREATE TABLE own_photo_file (
              photo_id TEXT PRIMARY KEY,
              bytes INTEGER NOT NULL,
              due INTEGER NOT NULL
            );
            CREATE TRIGGER own_photo_deleted AFTER DELETE ON own_photo BEGIN
              INSERT INTO own_photo_file (photo_id, bytes, due) VALUES (OLD.id, OLD.bytes, 0);
            END;
          `)
        },
      },
      {
        id: 9,
        up: (database) => {
          database.exec('ALTER TABLE own_photo ADD COLUMN upload TEXT')
        },
      },
    ])
  }

  /** The account may change while the picture is converted and stored, so it is asked about twice. */
  async add(
    accountId: string,
    picture: Uint8Array,
    upload?: string,
  ): Promise<AddRefusal | OwnPhoto> {
    const refusal = this.refusal(accountId)
    if (refusal) return refusal
    const { images, store } = this.dependencies
    if (!images || !store) return 'photos_unavailable'
    const converted = await images.convert(picture)
    if (typeof converted === 'string') return converted

    const id = `own-${randomUUID()}`
    const bytes = converted.photo.length + converted.thumbnail.length
    if (!this.reserve(id, bytes)) return 'storage_full'
    const keys = fileKeys(id)
    try {
      await Promise.all([
        store.put(keys.photo, converted.photo, undefined, contentType),
        store.put(keys.thumbnail, converted.thumbnail, undefined, contentType),
      ])
    } catch (error) {
      // What did get there is deleted once it is due, and by then no put can still arrive.
      log('Storing a photo failed', { error: errorKind(error) })
      return 'photos_unavailable'
    }
    const photo = this.keep(accountId, id, bytes, converted, upload)
    if (typeof photo === 'string') await this.removeFiles()
    return photo
  }

  /** Has the account add no more. Like `unblock`, it returns whether it changed anything. */
  block(accountId: string): boolean {
    const { changes } = this.db
      .prepare('INSERT OR IGNORE INTO own_photo_block (user_id, created_at) VALUES (?, ?)')
      .run(accountId, this.clock.now().toISOString())
    return Number(changes) > 0
  }

  /** Since when the owner has had the account add none, or null. */
  blockedSince(accountId: string): null | string {
    const row = this.db
      .prepare('SELECT created_at AS since FROM own_photo_block WHERE user_id = ?')
      .get(accountId) as undefined | { since: string }
    return row?.since ?? null
  }

  /** The oldest first. */
  list(accountId: string): OwnPhoto[] {
    const rows = this.db
      .prepare(
        `SELECT id, bytes, width, height, focus_x, focus_y, created_at, upload
         FROM own_photo WHERE user_id = ? ORDER BY seq`,
      )
      .all(accountId) as PhotoRow[]
    return rows.map(viewPhoto)
  }

  /** Undefined when the account has no such photo, whether or not another has. */
  async open(
    accountId: string,
    id: string,
    size: PhotoSize,
  ): Promise<'photos_unavailable' | { bytes: Uint8Array; contentType: string } | undefined> {
    const isOwn = this.db
      .prepare('SELECT 1 FROM own_photo WHERE id = ? AND user_id = ?')
      .get(id, accountId)
    if (!isOwn) return undefined
    const { store } = this.dependencies
    if (!store) return 'photos_unavailable'
    let bytes: Uint8Array | undefined
    try {
      bytes = await store.get(fileKeys(id)[size])
    } catch (error) {
      log('Reading a photo failed', { error: errorKind(error) })
      return 'photos_unavailable'
    }
    // As after a restore of a database from before the photo was deleted. The sweep sees to it.
    if (!bytes) log('A photo has no file', { photo: id })
    return bytes && { bytes, contentType }
  }

  /** Deletes all of the account's photos. `waiting` is how many photos still have files to go. */
  async purge(accountId: string): Promise<{ deleted: number; waiting: number }> {
    const { changes } = this.db.prepare('DELETE FROM own_photo WHERE user_id = ?').run(accountId)
    return { deleted: Number(changes), waiting: await this.removeFiles() }
  }

  /** Why the account cannot add one now, before its picture is known. */
  refusal(accountId: string): 'photos_unavailable' | 'storage_full' | AccountRefusal | undefined {
    const { images, store } = this.dependencies
    if (!images || !store) return 'photos_unavailable'
    return this.accountRefusal(accountId) ?? (this.hasRoom(1) ? undefined : 'storage_full')
  }

  /** The photo is gone at once. Its files are too, or go at a later sweep if the store fails. */
  async remove(accountId: string, id: string): Promise<boolean> {
    const { changes } = this.db
      .prepare('DELETE FROM own_photo WHERE id = ? AND user_id = ?')
      .run(id, accountId)
    if (Number(changes) === 0) return false
    await this.removeFiles()
    return true
  }

  /**
   * Deletes the files of photos that are no more, the last deleted first, and returns how many photos
   * still have some. It never fails: what is left is for the next time. Once the signal is aborted it
   * ends at once, and touches the database no more.
   */
  async removeFiles(
    signal = AbortSignal.timeout(this.dependencies.removeWithinMs ?? 5000),
  ): Promise<number> {
    const { store } = this.dependencies
    const rows = this.db
      .prepare('SELECT photo_id AS id FROM own_photo_file WHERE due <= ? ORDER BY rowid DESC')
      .all(this.clock.now().getTime()) as { id: string }[]
    if (!store || rows.length === 0) return rows.length

    let left = rows.length
    let failure: unknown
    for (let start = 0; start < rows.length && !signal.aborted; start += batchSize) {
      const results = await Promise.allSettled(
        rows.slice(start, start + batchSize).map(async ({ id }) => {
          const { photo, thumbnail } = fileKeys(id)
          await orAborted(Promise.all([store.delete(photo), store.delete(thumbnail)]), signal)
          this.db.prepare('DELETE FROM own_photo_file WHERE photo_id = ?').run(id)
        }),
      )
      const failures = results.filter((result) => result.status === 'rejected')
      left -= results.length - failures.length
      failure ??= failures[0]?.reason
      // The store is down, and would keep us waiting for each.
      if (failures.length === results.length) break
    }
    if (left > 0) {
      log('Files of deleted photos are left for the next sweep', {
        error: errorKind(failure),
        photos: left,
      })
    }
    return left
  }

  /** Whether the account has the photo, or `invalid` for a place that is not in it. */
  setFocus(accountId: string, id: string, { x, y }: OwnPhoto['focus']): 'invalid' | boolean {
    // Not a number fails this too.
    if (![x, y].every((part) => part >= 0 && part <= 100)) return 'invalid'
    const { changes } = this.db
      .prepare('UPDATE own_photo SET focus_x = ?, focus_y = ? WHERE id = ? AND user_id = ?')
      .run(x, y, id, accountId)
    return Number(changes) > 0
  }

  /**
   * Has the photos and the files agree again, as after a restore they may not: it deletes files that
   * no photo has, and photos that lack a file. When that would be more than half of either, it is
   * more likely that the bucket or the database is the wrong one, and it only says so.
   */
  async sweep(signal: AbortSignal): Promise<void> {
    const { store } = this.dependencies
    if (!store) return
    const ids = (table: 'own_photo_file' | 'own_photo', column: 'id' | 'photo_id') =>
      (this.db.prepare(`SELECT ${column} AS id FROM ${table}`).all() as { id: string }[]).map(
        ({ id }) => id,
      )
    // Before the list, as a photo that is added meanwhile is not in it.
    const photos = ids('own_photo', 'id')
    const keys = new Set((await orAborted(store.list(), signal)).map(({ key }) => key))
    // After it, as an upload is noted before its files are stored.
    const known = new Set([...ids('own_photo', 'id'), ...ids('own_photo_file', 'photo_id')])

    const stored = new Set([...keys].flatMap((key) => key.match(filePattern)?.[1] ?? []))
    const unknown = [...stored].filter((id) => !known.has(id))
    if (unknown.length * 2 > stored.size) {
      log('Most files are of no photo here. None was deleted', { photos: unknown.length })
    } else {
      const note = this.db.prepare(
        'INSERT OR IGNORE INTO own_photo_file (photo_id, bytes, due) VALUES (?, 0, 0)',
      )
      for (const id of unknown) note.run(id)
    }

    const lacking = photos.filter((id) => Object.values(fileKeys(id)).some((key) => !keys.has(key)))
    if (lacking.length * 2 > photos.length) {
      log('Most photos have no file. None was deleted', { photos: lacking.length })
    } else {
      const remove = this.db.prepare('DELETE FROM own_photo WHERE id = ?')
      for (const id of lacking) remove.run(id)
    }
    await this.removeFiles(signal)
  }

  unblock(accountId: string): boolean {
    const { changes } = this.db
      .prepare('DELETE FROM own_photo_block WHERE user_id = ?')
      .run(accountId)
    return Number(changes) > 0
  }

  /** Why the account may add none now. One that is deleted has not paid either. */
  private accountRefusal(accountId: string): AccountRefusal | undefined {
    if (this.db.prepare('SELECT 1 FROM own_photo_block WHERE user_id = ?').get(accountId)) {
      return 'blocked'
    }
    if (!this.dependencies.entitlements.capabilities(accountId).canUpload) return 'not_paid'
    const { count } = this.db
      .prepare('SELECT COUNT(*) AS count FROM own_photo WHERE user_id = ?')
      .get(accountId) as { count: number }
    return count >= PAID.photos ? 'too_many_photos' : undefined
  }

  /** Files that are still to be deleted, or on their way, take up room like any other. */
  private hasRoom(bytes: number): boolean {
    const { used } = this.db
      .prepare(
        `SELECT (SELECT COALESCE(SUM(bytes), 0) FROM own_photo)
              + (SELECT COALESCE(SUM(bytes), 0) FROM own_photo_file) AS used`,
      )
      .get() as { used: number }
    return used + bytes <= (this.dependencies.totalBytes ?? 0)
  }

  /** Writes the row of a photo whose files are there, or has them deleted. */
  private keep(
    accountId: string,
    id: string,
    bytes: number,
    { height, width }: ConvertedPhoto,
    upload?: string,
  ): 'photos_unavailable' | AccountRefusal | OwnPhoto {
    return this.write(() => {
      const refusal = this.accountRefusal(accountId)
      if (refusal) {
        this.db.prepare('UPDATE own_photo_file SET due = 0 WHERE photo_id = ?').run(id)
        return refusal
      }
      const now = this.clock.now()
      const { changes } = this.db
        .prepare('DELETE FROM own_photo_file WHERE photo_id = ? AND due > ?')
        .run(id, now.getTime())
      // It took so long that a sweep may have the files.
      if (Number(changes) === 0) return 'photos_unavailable'
      const row = this.db
        .prepare(
          `INSERT INTO own_photo (id, user_id, bytes, width, height, created_at, upload)
           VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *`,
        )
        .get(id, accountId, bytes, width, height, now.toISOString(), upload ?? null) as PhotoRow
      return viewPhoto(row)
    })
  }

  /** Takes up the room before anything is stored, so that a crash leaves no file unheard of. */
  private reserve(id: string, bytes: number): boolean {
    return this.write(() => {
      if (!this.hasRoom(bytes)) return false
      this.db
        .prepare('INSERT INTO own_photo_file (photo_id, bytes, due) VALUES (?, ?, ?)')
        .run(id, bytes, this.clock.now().getTime() + uploadMs)
      return true
    })
  }

  private write<T>(change: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = change()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      try {
        this.db.exec('ROLLBACK')
      } catch {
        // Keep the original SQLite failure.
      }
      throw error
    }
  }
}

const viewPhoto = (row: PhotoRow): OwnPhoto => ({
  bytes: row.bytes,
  created: row.created_at,
  focus: { x: row.focus_x, y: row.focus_y },
  height: row.height,
  id: row.id,
  ...(row.upload === null ? {} : { upload: row.upload }),
  width: row.width,
})

function log(message: string, details: { error?: string; photo?: string; photos?: number }): void {
  console.error(JSON.stringify({ ...details, level: 'error', message, source: 'photos' }))
}
