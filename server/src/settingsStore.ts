import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import * as v from 'valibot'

import { content, itemBytes, syncedShapes } from '@/sync/shapes/index.js'

/** How much an item remembers: the contents it has held, those it never held, and the edits taken. */
const rememberedContents = 50
const rememberedEdits = 500

export type SyncItem = 'layout' | 'onboarding' | 'settings'
export type StoredItem = { v: number; value: unknown }
export type SettingsSnapshot = { items: Partial<Record<SyncItem, StoredItem>>; rev: number }
export type PutResult = { changed: boolean; rev: number; saved: StoredItem }
export type PutError =
  'already_taken' | 'held_before' | 'invalid' | 'older_version' | 'too_large' | 'unknown_item'

const HashSchema = v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/))
const MarkSchema = v.object({
  dryRun: v.optional(v.boolean(), false),
  edit: v.optional(
    v.object({
      base: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(0))),
      id: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
      replaced: v.optional(v.pipe(v.array(HashSchema), v.maxLength(rememberedContents)), []),
    }),
  ),
  over: v.optional(HashSchema),
})

/**
 * What a device says of the value it sends. With `edit`, a person made it there. Without, it is an
 * arrival: it came to the device by browser sync, and may be old. See "The sync contract" in the
 * README.
 */
export type Mark = v.InferOutput<typeof MarkSchema>

export function readMark(body: unknown): Mark | undefined {
  const parsed = v.safeParse(MarkSchema, body)
  return parsed.success ? parsed.output : undefined
}

export const contentHash = (value: unknown): string =>
  createHash('sha256').update(content(value)).digest('hex')

export class SettingsStore {
  /**
   * A restored dump counts its revisions again from an earlier one, for other contents. The server is
   * stopped for a restore, so a part that is new at each start tells the two apart.
   */
  private readonly start = randomUUID()

  constructor(
    private readonly db: DatabaseSync,
    private readonly clock: { now: () => Date } = { now: () => new Date() },
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS settings_account (
        user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
        rev INTEGER NOT NULL DEFAULT 0,
        last_used_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS settings_item (
        user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
        item TEXT NOT NULL,
        v INTEGER NOT NULL,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, item)
      );
      CREATE TABLE IF NOT EXISTS settings_content (
        seq INTEGER PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
        item TEXT NOT NULL,
        hash TEXT NOT NULL,
        held INTEGER NOT NULL,
        arrived_rev INTEGER,
        UNIQUE (user_id, item, hash)
      );
      CREATE TABLE IF NOT EXISTS settings_edit (
        seq INTEGER PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
        item TEXT NOT NULL,
        edit_id TEXT NOT NULL,
        UNIQUE (user_id, item, edit_id)
      );
    `)
  }

  get(userId: string): SettingsSnapshot {
    this.ensureAccount(userId)
    const account = this.db
      .prepare('SELECT rev FROM settings_account WHERE user_id = ?')
      .get(userId) as { rev: number }
    const items: SettingsSnapshot['items'] = {}
    const rows = this.db
      .prepare('SELECT item, v, value FROM settings_item WHERE user_id = ?')
      .all(userId) as { item: string; v: number; value: string }[]
    for (const row of rows) {
      if (isSyncItem(row.item)) items[row.item] = { v: row.v, value: JSON.parse(row.value) }
    }
    return { items, rev: account.rev }
  }

  put(
    userId: string,
    item: string,
    value: unknown,
    mark: Mark = { dryRun: false },
  ): PutError | PutResult {
    if (!isSyncItem(item)) return 'unknown_item'
    if (itemBytes(item, value) > 8192) return 'too_large'
    const version = itemVersion(item, value)
    if (version === undefined) return 'invalid'

    // The account tools write from a second process. `ensureAccount` writes first, so a plain BEGIN
    // would take the write lock just as early; IMMEDIATE keeps that true if a read ever comes first.
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.ensureAccount(userId)
      const result = this.take(userId, item, { v: version, value }, mark)
      this.db.exec(mark.dryRun || typeof result === 'string' ? 'ROLLBACK' : 'COMMIT')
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

  /** What a device keeps to ask whether anything has changed since. */
  tag(rev: number): string {
    return `${this.start}.${rev}`
  }

  touch(userId: string, now: Date): void {
    this.ensureAccount(userId)
    this.db
      .prepare(
        `UPDATE settings_account SET last_used_at = ?
         WHERE user_id = ? AND (last_used_at IS NULL OR last_used_at <= ?)`,
      )
      .run(now.getTime(), userId, now.getTime() - 60 * 60 * 1000)
  }

  private ensureAccount(userId: string): void {
    this.db
      .prepare('INSERT INTO settings_account (user_id) VALUES (?) ON CONFLICT(user_id) DO NOTHING')
      .run(userId)
  }

  /** Remembers a content as the latest seen. One that was only ever replaced on a device is not held. */
  private recordContent(
    userId: string,
    item: SyncItem,
    hash: string,
    { arrivedRev, held }: { arrivedRev?: number; held: boolean },
  ): void {
    if (syncedShapes[item].merges) return
    this.db
      .prepare(
        `INSERT INTO settings_content (user_id, item, hash, held, arrived_rev)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, item, hash) DO UPDATE SET
           seq = (SELECT MAX(seq) + 1 FROM settings_content),
           held = MAX(held, excluded.held),
           arrived_rev = COALESCE(excluded.arrived_rev, arrived_rev)`,
      )
      .run(userId, item, hash, Number(held), arrivedRev ?? null)
    this.db
      .prepare(
        `DELETE FROM settings_content WHERE user_id = ? AND item = ? AND held = ? AND seq NOT IN (
           SELECT seq FROM settings_content WHERE user_id = ? AND item = ? AND held = ?
           ORDER BY seq DESC LIMIT ?
         )`,
      )
      .run(userId, item, Number(held), userId, item, Number(held), rememberedContents)
  }

  private recordEdit(userId: string, item: SyncItem, edit: Mark['edit']): void {
    if (!edit || syncedShapes[item].merges) return
    // Contents that were on the device for a moment. Browser sync may still bring one from there.
    for (const hash of edit.replaced) this.recordContent(userId, item, hash, { held: false })
    this.db
      .prepare(
        `INSERT INTO settings_edit (user_id, item, edit_id) VALUES (?, ?, ?)
         ON CONFLICT(user_id, item, edit_id) DO NOTHING`,
      )
      .run(userId, item, edit.id)
    this.db
      .prepare(
        `DELETE FROM settings_edit WHERE user_id = ? AND item = ? AND seq NOT IN (
           SELECT seq FROM settings_edit WHERE user_id = ? AND item = ? ORDER BY seq DESC LIMIT ?
         )`,
      )
      .run(userId, item, userId, item, rememberedEdits)
  }

  private rev(userId: string): number {
    const account = this.db
      .prepare('SELECT rev FROM settings_account WHERE user_id = ?')
      .get(userId) as { rev: number }
    return account.rev
  }

  /** Decides about one value and stores it, inside `put`'s transaction. */
  private take(
    userId: string,
    item: SyncItem,
    saved: StoredItem,
    { edit, over }: Mark,
  ): PutError | PutResult {
    const existing = this.db
      .prepare('SELECT v, value FROM settings_item WHERE user_id = ? AND item = ?')
      .get(userId, item) as { v: number; value: string } | undefined
    if (existing && (saved.v < existing.v || existing.v > syncedShapes[item].version)) {
      return 'older_version'
    }
    const current = existing && contentHash(JSON.parse(existing.value))
    const hash = contentHash(saved.value)
    if (current === hash) {
      this.recordEdit(userId, item, edit)
      return { changed: false, rev: this.rev(userId), saved }
    }

    if (!syncedShapes[item].merges) {
      const known = this.db
        .prepare(
          `SELECT arrived_rev AS arrivedRev FROM settings_content
           WHERE user_id = ? AND item = ? AND hash = ?`,
        )
        .get(userId, item, hash) as { arrivedRev: number | null } | undefined
      if (edit) {
        const isTaken = this.db
          .prepare('SELECT 1 FROM settings_edit WHERE user_id = ? AND item = ? AND edit_id = ?')
          .get(userId, item, edit.id)
        // The same edit can also have come from another device, which got it by browser sync first.
        const hasArrivedSince =
          edit.base !== undefined && known != null && (known.arrivedRev ?? 0) > edit.base
        if (isTaken || hasArrivedSince) return 'already_taken'
      } else if (known && (over === undefined || over !== current)) return 'held_before'
      // Not there yet when a server from before this memory stored it.
      if (current) this.recordContent(userId, item, current, { held: true })
    }

    this.db
      .prepare(
        `INSERT INTO settings_item (user_id, item, v, value, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, item) DO UPDATE SET
           v = excluded.v, value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(userId, item, saved.v, JSON.stringify(saved.value), this.clock.now().getTime())
    this.db.prepare('UPDATE settings_account SET rev = rev + 1 WHERE user_id = ?').run(userId)
    const rev = this.rev(userId)
    this.recordContent(userId, item, hash, { arrivedRev: edit ? undefined : rev, held: true })
    this.recordEdit(userId, item, edit)
    return { changed: true, rev, saved }
  }
}

function isSyncItem(item: string): item is SyncItem {
  return item === 'layout' || item === 'settings' || item === 'onboarding'
}

function itemVersion(item: SyncItem, value: unknown): number | undefined {
  if (item === 'settings' || item === 'onboarding') {
    const checked = syncedShapes[item].check(value)
    return checked.ok ? checked.v : undefined
  }
  if (!v.safeParse(syncedShapes.layout.schema, value).success) return undefined
  if (typeof value !== 'object' || value === null) return undefined
  const version = 'v' in value ? value.v : 1
  return typeof version === 'number' && Number.isSafeInteger(version) && version >= 1
    ? version
    : undefined
}
