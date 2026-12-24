import type { DatabaseSync } from 'node:sqlite'

import { content, iconIdOf, iconName, syncedIcon } from '@/sync/shapes/index.js'

export type IconError = 'other_content' | 'too_many_icons'
type StoredIcon = { v: number; value: unknown }

/** How many icons an account may have. A page has eight Widgets at most. */
const iconLimit = 32
/** How long an icon stays once the account's Layout does not name it. */
const unnamedMs = 7 * 24 * 60 * 60 * 1000

/**
 * Whether the account's stored Layout names an icon. The id is looked for in its text, as the server
 * interprets no Widget's options.
 */
const isNamed = `EXISTS (
  SELECT 1 FROM settings_item
  WHERE settings_item.user_id = settings_icon.user_id AND item = 'layout'
    AND instr(settings_item.value, settings_icon.icon_id) > 0
)`

/**
 * The icons of Quick dials. Each is written once under a random id and never edited. Devices send no
 * deletion: an icon goes once the Layout has not named it for a week, or when there is no room.
 */
export class Icons {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS settings_icon (
        seq INTEGER PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
        icon_id TEXT NOT NULL,
        v INTEGER NOT NULL,
        value TEXT NOT NULL,
        unnamed_since INTEGER,
        UNIQUE (user_id, icon_id)
      );
    `)
  }

  /** The version of a value that is an icon, or undefined when it is none. */
  static version(value: unknown): number | undefined {
    const checked = syncedIcon.check(value)
    return checked.ok ? checked.v : undefined
  }

  /** Stores an icon that is not there yet, inside the caller's transaction. */
  add(
    userId: string,
    id: string,
    { v, value }: StoredIcon,
    now: Date,
  ): { changed: boolean } | IconError {
    const existing = this.get(userId, id)
    if (existing) {
      if (content(existing.value) !== content(value)) return 'other_content'
      // The Layout that names it is about to come.
      this.db
        .prepare(
          `UPDATE settings_icon SET unnamed_since = ?
           WHERE user_id = ? AND icon_id = ? AND unnamed_since IS NOT NULL`,
        )
        .run(now.getTime(), userId, id)
      return { changed: false }
    }

    const excess = this.names(userId).length - iconLimit + 1
    if (excess > 0) {
      const { changes } = this.db
        .prepare(
          `DELETE FROM settings_icon WHERE seq IN (
             SELECT seq FROM settings_icon WHERE user_id = ? AND NOT ${isNamed}
             ORDER BY unnamed_since, seq LIMIT ?
           )`,
        )
        .run(userId, excess)
      if (Number(changes) < excess) return 'too_many_icons'
    }
    this.db
      .prepare(
        `INSERT INTO settings_icon (user_id, icon_id, v, value, unnamed_since)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(userId, id, v, JSON.stringify(value), now.getTime())
    this.note(now, userId)
    return { changed: true }
  }

  get(userId: string, id: string): StoredIcon | undefined {
    const row = this.db
      .prepare('SELECT v, value FROM settings_icon WHERE user_id = ? AND icon_id = ?')
      .get(userId, id) as { v: number; value: string } | undefined
    return row && { v: row.v, value: JSON.parse(row.value) }
  }

  names(userId: string): string[] {
    const rows = this.db
      .prepare('SELECT icon_id AS id FROM settings_icon WHERE user_id = ? ORDER BY seq')
      .all(userId) as { id: string }[]
    return rows.map(({ id }) => iconName(id))
  }

  /**
   * Removes the icons that no Layout has named for long enough, of one account or of all, inside the
   * caller's transaction. Says whose went.
   */
  sweep(now: Date, userId?: string): string[] {
    this.note(now, userId)
    const rows = this.db
      .prepare(
        `DELETE FROM settings_icon WHERE unnamed_since <= ? AND (? IS NULL OR user_id = ?)
         RETURNING user_id AS id`,
      )
      .all(now.getTime() - unnamedMs, userId ?? null, userId ?? null) as { id: string }[]
    return [...new Set(rows.map(({ id }) => id))]
  }

  /** Notes since when each icon is not named, and forgets it for those that are. */
  private note(now: Date, userId?: string): void {
    this.db
      .prepare(
        `UPDATE settings_icon
         SET unnamed_since = CASE WHEN ${isNamed} THEN NULL ELSE COALESCE(unnamed_since, ?) END
         WHERE ? IS NULL OR user_id = ?`,
      )
      .run(now.getTime(), userId ?? null, userId ?? null)
  }
}

const hasTable = (db: DatabaseSync, name: string): boolean =>
  db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(name) !==
  undefined

/** The nightly sweep. A device learns of what went by the revision, and sends it again if need be. */
export function sweepIcons(db: DatabaseSync, now: Date): void {
  if (!hasTable(db, 'settings_icon')) return
  db.exec('BEGIN IMMEDIATE')
  try {
    const raise = db.prepare('UPDATE settings_account SET rev = rev + 1 WHERE user_id = ?')
    for (const userId of new Icons(db).sweep(now)) raise.run(userId)
    db.exec('COMMIT')
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // Keep the original SQLite failure.
    }
    throw error
  }
}

/** An account's icons by name, for its export. */
export function exportIcons(db: DatabaseSync, userId: string): Record<string, StoredIcon> {
  // The tools may meet a database that no server with icons has opened yet.
  if (!hasTable(db, 'settings_icon')) return {}
  const icons = new Icons(db)
  return Object.fromEntries(
    icons.names(userId).map((name) => [name, icons.get(userId, iconIdOf(name)!)!]),
  )
}
