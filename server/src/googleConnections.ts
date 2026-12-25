import { randomBytes, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

import { orAborted } from './abort.js'
import { runMigrations } from './database.js'
import type { Entitlements } from './entitlements.js'
import { errorKind } from './errors.js'
import { type GoogleGateway, googleScopes } from './googleGateway.js'
import type { Seal } from './seal.js'
import { Turns } from './turns.js'

export const maximumConnections = 5
/** Google's last an hour. The page has to be able to use what it is given. */
const leftAtLeastMs = 5 * 60 * 1000
/** One that Google has just given is as fresh as another would be. */
const freshMs = 30 * 1000
/** Google itself ends a token that nobody has used for six months. */
const revocableDays = 180

/** The link between an account and one Google account. `account` is the Google account's address. */
export type Connection = {
  account: string
  /**
   * What the devices scramble the ids of its Google calendars with, for the Layout: such an id can be
   * a colleague's address. Null when it cannot be read, as its key is not in the settings.
   */
  calendarKey: string | null
  /** When the person last agreed to it at Google. */
  connected: string
  created: string
  id: string
  /** Whether Google still takes its token. If not, the person has to connect it again. */
  needsReconnect: boolean
}

export type CalendarRefusal = 'google_unavailable' | 'lapsed' | 'not_paid'
export type ConnectRefusal = 'missing_scopes' | 'too_many_connections' | CalendarRefusal
export type TokenRefusal = 'needs_reconnect' | 'not_found' | CalendarRefusal
export type AccessToken = { accessToken: string; expiresAt: string }

type Dependencies = {
  clock: { now: () => Date }
  db: DatabaseSync
  entitlements: Entitlements
  /** Both are left out when Google is not configured, and by tools that only read. */
  google?: { gateway: GoogleGateway; seal: Seal }
  /** How long one request may wait for Google to revoke. */
  revokeWithinMs?: number
}

type Row = {
  calendar_key: string
  connected_at: string | null
  created_at: string
  google_account: string
  id: string
  needs_reconnect: number
  token: string
}

/** So that neither value can take the other's place. */
const keyLabel = (id: string) => `${id} calendars`

type Revocation = { connection_id: string; google_account: string; token: string }

type Kept = { at: number; expiresAt: number; sealed: string; token: string }

/**
 * The Google connections of accounts. A connection that is deleted, whoever does it, leaves its token
 * in `google_revocation` until Google has revoked it.
 */
export class GoogleConnections {
  readonly isOn: boolean
  private readonly asking = new Map<
    string,
    Promise<'google_unavailable' | 'needs_reconnect' | Kept>
  >()
  /** The access tokens there are, by connection. They are never stored. */
  private readonly kept = new Map<string, Kept>()

  /**
   * Connecting and revoking, one at a time: Google would end what a person has just agreed to together
   * with an older token of the same Google account.
   */
  private readonly turns = new Turns()

  constructor(private readonly dependencies: Dependencies) {
    this.isOn = dependencies.google !== undefined
    runMigrations(dependencies.db, [
      {
        id: 8,
        up: (database) => {
          // The trigger also runs when the account's rows go with it.
          database.exec(`
            CREATE TABLE google_connection (
              seq INTEGER PRIMARY KEY,
              id TEXT NOT NULL UNIQUE,
              user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
              google_account TEXT NOT NULL,
              token TEXT NOT NULL,
              calendar_key TEXT NOT NULL,
              needs_reconnect INTEGER NOT NULL DEFAULT 0,
              created_at TEXT NOT NULL,
              UNIQUE (user_id, google_account)
            );
            CREATE INDEX google_connection_account ON google_connection (google_account);
            CREATE TABLE google_revocation (
              connection_id TEXT PRIMARY KEY,
              google_account TEXT NOT NULL,
              token TEXT NOT NULL,
              -- By the first sweep after, which gives up on it in the end.
              noted_on TEXT
            );
            CREATE TRIGGER google_connection_deleted AFTER DELETE ON google_connection BEGIN
              INSERT INTO google_revocation (connection_id, google_account, token)
              VALUES (OLD.id, OLD.google_account, OLD.token);
            END;
          `)
        },
      },
      {
        id: 10,
        up: (database) => {
          database.exec('ALTER TABLE google_connection ADD COLUMN connected_at TEXT')
        },
      },
    ])
  }

  /** A token the page can read events with. `isFresh` is for after Google refused the last one. */
  async accessToken(
    accountId: string,
    id: string,
    { isFresh = false } = {},
  ): Promise<AccessToken | TokenRefusal> {
    const refusal = this.refusal(accountId)
    if (refusal) return refusal
    const row = this.row(accountId, id)
    if (!row) return 'not_found'
    if (row.needs_reconnect) return 'needs_reconnect'
    const now = this.dependencies.clock.now().getTime()
    const kept = this.kept.get(id)
    const isGood =
      kept?.sealed === row.token &&
      kept.expiresAt - now > leftAtLeastMs &&
      (!isFresh || now - kept.at < freshMs)
    const answer = isGood ? kept : await this.ask(row)
    if (typeof answer === 'string') return answer
    // Google was asked for whoever asked first, and this one may have disconnected since.
    if (!this.row(accountId, id)) return 'not_found'
    return { accessToken: answer.token, expiresAt: new Date(answer.expiresAt).toISOString() }
  }

  /**
   * Keeps the connection that a person has just agreed to at Google. The same Google account again is
   * the same connection, with its new token. A token that is not kept is not revoked either: that
   * would end every other connection of the Google account.
   */
  connect(accountId: string, code: string): Promise<'connected' | ConnectRefusal> {
    return this.turns.take('google', () => this.connectNow(accountId, code))
  }

  /** It is gone at once. Google hears of it now, or at a later sweep if it does not answer. */
  async disconnect(accountId: string, id: string): Promise<boolean> {
    const { changes } = this.dependencies.db
      .prepare('DELETE FROM google_connection WHERE id = ? AND user_id = ?')
      .run(id, accountId)
    if (Number(changes) === 0) return false
    this.kept.delete(id)
    await this.revoke()
    return true
  }

  /** The oldest first. */
  list(accountId: string): Connection[] {
    const rows = this.dependencies.db
      .prepare('SELECT * FROM google_connection WHERE user_id = ? ORDER BY seq')
      .all(accountId) as Row[]
    return rows.map((row) => ({
      account: row.google_account,
      calendarKey: this.dependencies.google?.seal.open(row.calendar_key, keyLabel(row.id)) ?? null,
      connected: row.connected_at ?? row.created_at,
      created: row.created_at,
      id: row.id,
      needsReconnect: row.needs_reconnect === 1,
    }))
  }

  /** Why the account may use no Google calendar now. */
  refusal(accountId: string): CalendarRefusal | undefined {
    const { entitlements } = this.dependencies
    const { state } = entitlements.capabilities(accountId).calendar
    if (state !== 'on') return state === 'paused' ? 'lapsed' : 'not_paid'
    return this.isOn ? undefined : 'google_unavailable'
  }

  /**
   * Has Google revoke what was deleted. It never fails: what is left is for the next time. Google ends
   * all that a Google account agreed to, so a token waits while another connection of it still works.
   */
  async revoke(
    signal = AbortSignal.timeout(this.dependencies.revokeWithinMs ?? 5000),
  ): Promise<void> {
    const { db, google } = this.dependencies
    if (!google) return
    const rows = db.prepare('SELECT * FROM google_revocation').all() as Revocation[]
    for (const row of rows) {
      if (signal.aborted) return
      const id = row.connection_id
      this.kept.delete(id)
      try {
        // Its turn is over only once Google has answered, though nobody waits for that any more.
        await orAborted(
          this.turns.take('google', () => this.revokeOne(row, google, signal)),
          signal,
        )
      } catch (error) {
        log('Revoking failed, and is tried again tonight', { error: errorKind(error), id })
      }
    }
  }

  /** Ends the connections of accounts whose plan ended too long ago, and revokes what is left to. */
  async sweep(signal: AbortSignal): Promise<void> {
    const { clock, db, entitlements } = this.dependencies
    const accounts = db.prepare('SELECT DISTINCT user_id AS id FROM google_connection').all() as {
      id: string
    }[]
    for (const { id } of accounts) {
      if (entitlements.capabilities(id).calendar.state !== 'off') continue
      db.prepare('DELETE FROM google_connection WHERE user_id = ?').run(id)
    }
    const now = clock.now().getTime()
    const isoDaysAgo = (days: number) => new Date(now - days * 24 * 60 * 60 * 1000).toISOString()
    db.prepare('UPDATE google_revocation SET noted_on = ? WHERE noted_on IS NULL').run(
      isoDaysAgo(0),
    )
    db.prepare('DELETE FROM google_revocation WHERE noted_on < ?').run(isoDaysAgo(revocableDays))
    for (const [id, { expiresAt }] of this.kept) if (expiresAt <= now) this.kept.delete(id)
    await this.revoke(signal)
  }

  /** Asks Google once, however many ask here meanwhile. */
  private ask(row: Row): Promise<'google_unavailable' | 'needs_reconnect' | Kept> {
    // The token too, as one that was connected again meanwhile has another.
    const key = `${row.id} ${row.token}`
    const under = this.asking.get(key)
    if (under) return under
    const work = this.askGoogle(row).finally(() => this.asking.delete(key))
    this.asking.set(key, work)
    return work
  }

  private async askGoogle({
    id,
    token: sealed,
  }: Row): Promise<'google_unavailable' | 'needs_reconnect' | Kept> {
    const { clock, db, google } = this.dependencies
    const refreshToken = google?.seal.open(sealed, id)
    if (!google || !refreshToken) {
      log('A token cannot be read. Its key is not in the settings', { id })
      return 'needs_reconnect'
    }
    try {
      const at = clock.now().getTime()
      const access = await google.gateway.refresh(refreshToken)
      if (access === 'refused') {
        db.prepare(
          'UPDATE google_connection SET needs_reconnect = 1 WHERE id = ? AND token = ?',
        ).run(id, sealed)
        return 'needs_reconnect'
      }
      const kept = {
        at,
        expiresAt: at + access.expiresInSeconds * 1000,
        sealed,
        token: access.token,
      }
      if (db.prepare('SELECT 1 FROM google_connection WHERE id = ?').get(id))
        this.kept.set(id, kept)
      return kept
    } catch (error) {
      log('Google gave no access token', { error: errorKind(error), id })
      return 'google_unavailable'
    }
  }

  private async connectNow(accountId: string, code: string): Promise<'connected' | ConnectRefusal> {
    const { clock, db, google } = this.dependencies
    const refusal = this.refusal(accountId)
    if (refusal || !google) return refusal ?? 'google_unavailable'
    let account: string
    let refresh: string
    try {
      const agreed = await google.gateway.exchange(code)
      // Google lets a person agree to some and not to others.
      if (!googleScopes.every((scope) => agreed.scopes.includes(scope))) return 'missing_scopes'
      refresh = agreed.refresh
      account = (await google.gateway.mainCalendar(agreed.access.token)).toLowerCase()
    } catch (error) {
      log('Connecting failed', { error: errorKind(error) })
      return 'google_unavailable'
    }
    // The plan may have ended meanwhile, and the account be gone.
    const refusalNow = this.refusal(accountId)
    if (refusalNow) return refusalNow
    const connections = this.list(accountId)
    const existing = connections.find((connection) => connection.account === account)
    if (!existing && connections.length >= maximumConnections) return 'too_many_connections'
    const id = existing?.id ?? randomUUID()
    db.prepare(
      `INSERT INTO google_connection (id, user_id, google_account, token, calendar_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, google_account)
       DO UPDATE SET token = excluded.token, calendar_key = excluded.calendar_key,
         connected_at = excluded.created_at, needs_reconnect = 0`,
    ).run(
      id,
      accountId,
      account,
      google.seal.close(refresh, id),
      // The same again for the same Google account, as Layouts go by it, unless it cannot be read.
      google.seal.close(
        existing?.calendarKey ?? randomBytes(32).toString('base64url'),
        keyLabel(id),
      ),
      clock.now().toISOString(),
    )
    this.kept.delete(id)
    return 'connected'
  }

  private forgetRevocation(id: string): void {
    this.dependencies.db.prepare('DELETE FROM google_revocation WHERE connection_id = ?').run(id)
  }

  private async revokeOne(
    { connection_id: id, google_account: account, token: sealed }: Revocation,
    google: NonNullable<Dependencies['google']>,
    signal: AbortSignal,
  ): Promise<void> {
    const { db } = this.dependencies
    if (signal.aborted) return
    const isUsed = db
      .prepare('SELECT 1 FROM google_connection WHERE google_account = ? AND needs_reconnect = 0')
      .get(account)
    // Google ends all that the Google account agreed to, which is for the last connection to ask.
    if (isUsed) return this.forgetRevocation(id)
    const token = google.seal.open(sealed, id)
    if (!token)
      return log('A token to revoke cannot be read. Its key is not in the settings', { id })
    await google.gateway.revoke(token)
    if (signal.aborted) return
    this.forgetRevocation(id)
  }

  private row(accountId: string, id: string): Row | undefined {
    return this.dependencies.db
      .prepare('SELECT * FROM google_connection WHERE id = ? AND user_id = ?')
      .get(id, accountId) as Row | undefined
  }
}

function log(message: string, details: { error?: string; id?: string }): void {
  console.error(JSON.stringify({ ...details, level: 'error', message, source: 'google' }))
}
