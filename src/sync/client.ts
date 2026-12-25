import { useEffect, useState } from 'preact/hooks'

import { account, type AccountClient, type Session } from '@/account/account'
import { createBillingStorage } from '@/billing/storage'
import { exclusively, type ItemStorage } from '@/storage/guard'

import { contentHash, type Edit } from './edits'
import { createSyncedItems, type SyncedItems, type SyncValues } from './items'
import {
  contents,
  isBehind,
  isDrawnAlike,
  isEdit,
  isNews,
  isUnsent,
  planFirstSignIn,
  planPull,
} from './planning'
import { content, iconIdOf, iconName, isIconNamed } from './shapes'
import { createSyncState, type SyncRecord } from './state'

/** How soon after the last time the person may ask for a sync again. */
export const SYNC_NOW_EVERY_MS = 10_000

const READ_EVERY_MS = 30_000
/** Changes are sent once there has been none for this long, so that typing is one send. */
const SEND_AFTER_MS = 1000
/**
 * How long what this browser wrote has to stay in place before browser sync is taken to have it.
 * Until then an older value from there can still replace it: Chrome lets the value it downloads win
 * over a write it has not uploaded.
 */
const COMMITTED_AFTER_MS = 10 * 60_000
/** How many earlier contents of an item are remembered. */
const WAS_LIMIT = 50
/** How long after a first sign-in this browser's own page may still arrive by browser sync. */
const LATE_ARRIVALS_MS = 60 * 60_000
/** After a failure, while the tab stays open; the last one repeats. */
const RETRY_MINUTES = [1, 2, 4, 8, 10]
/** A request that hangs would keep the lock from every other tab. */
const REQUEST_TIMEOUT_MS = 30_000

export type FirstSignInChoiceValue = 'account' | 'browser'

export type SyncStatus = {
  /** When this browser and the account last agreed; null before the first time. */
  lastSyncedAt: number | null
  /** Whether the first sign-in found two different pages, and waits to hear which to keep. */
  needsChoice: boolean
  /** Whether a first sign-in is being settled. */
  syncing: boolean
}

type SyncClientOptions = {
  account: AccountClient
  items?: SyncedItems
  /** Runs one at a time across every tab of the browser. */
  lock?: <T>(run: () => Promise<T>) => Promise<T>
  now?: () => number
  /**
   * Calls `back` when the page is looked at again, or is back online, and `leave` when it is left.
   * Returns what stops it.
   */
  page?: (on: { back: () => void; leave: () => void }) => () => void
  sendAfterMs?: number
  storage?: ItemStorage
}

/** One run of the sync, as one account. */
type Pass = {
  /** The server's time at its last answer, if it said. This browser's own clock may be wrong. */
  at?: number
  /** Whether the question of whose page to keep is open. */
  isAsking: boolean
  /** The account's icons that could not be had or stored, for the passes after this one. */
  missingIcons: Set<string>
  record: SyncRecord
  /** The items the browser would not store, to be tried again. None of them is sent meanwhile. */
  rejected: Set<string>
  session: Session
  /** Whether the first sign-in to this account is behind us. */
  settled: boolean
  signal: AbortSignal
}

/** What is said of a value that is sent. Without any of it, it came by browser sync. */
type Mark = {
  dryRun?: boolean
  edit?: Partial<Pick<Edit, 'base' | 'replaced'>> & Pick<Edit, 'id'>
  /** The hash of the content it came over. */
  over?: string
}

/**
 * What became of a value: `new` when a dry run finds that it would be taken, `old` when the account had it before and has gone on, `newer` when the
 * account's is a newer version's, and `refused` when the server will not have it.
 */
type Sent = 'new' | 'newer' | 'old' | 'refused' | 'sent'

/** The account is signed out, or may not sync: the pass is over, and there is nothing to retry. */
class Stopped extends Error {}

const idle: SyncStatus = { lastSyncedAt: null, needsChoice: false, syncing: false }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const webLock = <T>(run: () => Promise<T>): Promise<T> =>
  // Every browser Lander runs in has them; the test DOM has not.
  navigator.locks ? (navigator.locks.request('lander-sync', run) as Promise<T>) : run()

const thisPage: NonNullable<SyncClientOptions['page']> = ({ back, leave }) => {
  const onVisibility = () => (document.visibilityState === 'visible' ? back() : leave())
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('online', back)
  window.addEventListener('pagehide', leave)
  return () => {
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('online', back)
    window.removeEventListener('pagehide', leave)
  }
}

/**
 * Keeps this browser's items and the account's the same, from the first sign-in on. The page never
 * waits for it: the page draws and saves browser storage, and this follows with one pass at a time,
 * across tabs too. A pass reads what changed on the server, if it is time to, writes that through
 * the items' guarded setters, and then sends what the server is not known to have. It compares
 * content, so nothing pulled is sent back, and a change nobody sent is found by the next pass.
 *
 * Browser sync carries the same items, late and in its own order, so a change here is one of two
 * things. A person's edit was saved by the page, which `Edit` records, and is always sent. Any other
 * is an arrival, and may be old: the server refuses it when the account has held it before, and then
 * the account's own is taken here.
 *
 * Icons are apart from all this, as one is written once and never edited: those that the Layout names
 * are sent before it, and stored here before it is.
 */
export class SyncClient {
  get status(): SyncStatus {
    return this.#status
  }
  #account: AccountClient
  /** How many passes have ended with both sides the same. */
  #agreed = 0
  /** Whether the next pass was asked for by the person, and when one last was. */
  #asked = false
  /** Whether that one ended with both sides the same. */
  #askedAgreed = false
  #askedAt = -Infinity
  /** The answer that is still to come, while there is one. */
  #asking: Promise<'failed' | 'synced' | 'too-soon'> | null = null
  #billing
  #choice: FirstSignInChoiceValue | undefined
  #controller = new AbortController()
  #items: SyncedItems
  #listeners = new Set<(status: SyncStatus) => void>()
  #lock
  #now
  #page
  /** Whether another pass is wanted, and whether it may read. */
  #queued = false
  #reads = false
  #retries = 0
  #retryTimer: ReturnType<typeof setTimeout> | undefined
  #running: Promise<void> | null = null
  #sendAfterMs
  #sendTimer: ReturnType<typeof setTimeout> | undefined
  #session: Session | null = null
  #started = false
  #state
  #status = idle
  /** Counts the looks at the session and at the status: only the latest one's answer counts. */
  #turns = { session: 0, status: 0 }

  constructor({
    account: client,
    storage,
    items = createSyncedItems(storage),
    lock = webLock,
    now = () => Date.now(),
    page = thisPage,
    sendAfterMs = SEND_AFTER_MS,
  }: SyncClientOptions) {
    this.#account = client
    this.#billing = createBillingStorage(storage)
    this.#items = items
    this.#lock = lock
    this.#now = now
    this.#page = page
    this.#sendAfterMs = sendAfterMs
    this.#state = createSyncState(storage)
  }

  /**
   * Answers the question of the first sign-in, for every item at once. By the time it resolves the
   * status says whether that worked.
   */
  async choose(choice: FirstSignInChoiceValue): Promise<void> {
    this.#choice = choice
    await this.#run()
    await this.#showStatus()
  }

  /** Follows whoever signs in on this page or in another tab. Returns what stops it. */
  start(): () => void {
    this.#started = true
    const stops = [
      this.#account.watchSession(() => void this.#followSession()),
      this.#items.onSave((name, saved, before) => this.#recordEdit(name, saved, before)),
      this.#items.watch(() => this.#sendSoon()),
      this.#state.watch(() => void this.#showStatus()),
      this.#page({
        back: () => {
          void this.#account.revokeStale()
          void this.#run({ read: true })
        },
        // The page may go before the answer comes. The next tab then finds what was not taken.
        leave: () => {
          if (this.#sendTimer !== undefined) void this.#run()
        },
      }),
    ]
    void this.#account.revokeStale()
    void this.#followSession()
    return () => {
      for (const stop of stops) stop()
      this.#started = false
      this.#queued = false
      this.#asked = false
      this.#reads = false
      this.#choice = undefined
      this.#turns.session += 1
      this.#turns.status += 1
      this.#changeSession(null)
      this.#setStatus(idle)
    }
  }

  subscribe(listener: (status: SyncStatus) => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /**
   * Reads and sends at once, however lately the account was read, because the person asked. Says
   * whether both sides now have the same. Asked again too soon, it does nothing and says so; asked
   * again while it is still at it, it is the same one.
   */
  syncNow(): Promise<'failed' | 'synced' | 'too-soon'> {
    this.#asking ??= this.#syncAsked().finally(() => {
      this.#asking = null
    })
    return this.#asking
  }

  /**
   * Records what both sides now have of an item: that it came by browser sync, was written here at
   * a time, or was only `heard` of. What they had before is remembered, if it was in place here.
   */
  async #agree(
    pass: Pass,
    name: string,
    value: unknown,
    since: 'heard' | number | undefined,
    change: Partial<SyncRecord> = {},
  ): Promise<void> {
    const { known, refused, uncommitted, was = {} } = pass.record
    const before = known[name]
    const now = content(value)
    const wasHere = before !== undefined && before !== now && uncommitted?.[name] !== 'heard'
    const isRemembered = wasHere && !this.#items.item(name)?.merge
    const earlier = isRemembered
      ? [...new Set([await contentHash(before), ...(was[name] ?? [])])].slice(0, WAS_LIMIT)
      : was[name]
    await this.#save(pass, {
      known: { ...known, [name]: now },
      refused: { ...refused, [name]: undefined },
      uncommitted: { ...uncommitted, [name]: since },
      ...(this.#items.item(name)?.namesIcons && {
        arriving: undefined,
        fetched: undefined,
      }),
      ...(earlier && { was: { ...was, [name]: earlier } }),
      ...change,
    })
  }

  /** Cancels what is running for the last session, and what it was going to retry. */
  #changeSession(session: Session | null): void {
    this.#session = session
    this.#controller.abort()
    this.#controller = new AbortController()
    this.#clearRetry()
    this.#clearSend()
  }

  /** Asked before every request and every write, as someone may have signed out since the last. */
  async #check({ session, signal }: Pick<Pass, 'session' | 'signal'>): Promise<void> {
    const current = await this.#account.session()
    if (signal.aborted || !isSame(current, session)) throw new Stopped()
  }

  #clearRetry(): void {
    clearTimeout(this.#retryTimer)
    this.#retryTimer = undefined
    this.#retries = 0
  }

  #clearSend(): void {
    clearTimeout(this.#sendTimer)
    this.#sendTimer = undefined
  }

  /**
   * Takes away again the icons that were stored here for a Layout there was then no room for. They are
   * fetched once more when it is in place. One that does not fit beside the icons of the page before
   * comes when the usual clean-up has taken those away. Says whether there were any.
   */
  async #dropFetched(pass: Pass): Promise<boolean> {
    const { fetched = [], icons = [] } = pass.record
    const here = await this.#items.icons.ids()
    const again = fetched.filter((id) => here.includes(id) && icons.includes(id))
    if (again.length === 0) return false
    for (const id of again) {
      await this.#check(pass)
      // One that the browser will not delete now is as if it had not been tried.
      await this.#items.icons.drop(id, pass.signal).catch(() => {})
    }
    pass.missingIcons.clear()
    return true
  }

  async #followSession(): Promise<void> {
    const turn = ++this.#turns.session
    const session = await this.#account.session()
    if (turn !== this.#turns.session || isSame(session, this.#session)) return
    this.#changeSession(session)
    void this.#showStatus()
    if (session) void this.#run({ read: true })
  }

  /** Whether both sides hold the same, apart from what the account is not to have. */
  async #hasAgreed({ record }: Pass): Promise<boolean> {
    for (const [name, value] of Object.entries(await this.#items.read())) {
      const item = this.#items.item(name)
      const known = record.known[name]
      if (content(value) === known) {
        if (item?.namesIcons && !(await this.#hasIcons(record, value))) return false
      } else if (
        item?.sendable(value) &&
        !record.notKept?.includes(name) &&
        isNews(item, value, known)
      ) {
        return false
      }
    }
    return true
  }

  /** Whether the icons a Layout names that one side has are on the other too. */
  async #hasIcons({ icons }: SyncRecord, layout: unknown): Promise<boolean> {
    if (!icons) return true
    const here = await this.#items.icons.ids()
    for (const id of new Set([...here, ...icons])) {
      if (!isIconNamed(layout, id) || (here.includes(id) && icons.includes(id))) continue
      if (icons.includes(id)) return false
      if (this.#items.icons.sendable(await this.#items.icons.read(id))) return false
    }
    return true
  }

  /**
   * Whether something was changed here while signed out, which there is no record of. Once it has been
   * asked about, only the two sides coming to be alike settles it.
   */
  async #hasLeft(pass: Pass, remote: SyncValues): Promise<boolean> {
    for (const [name, value] of Object.entries(await this.#items.read())) {
      const item = this.#items.item(name)
      const known = pass.record.known[name]
      if (!item?.sendable(value) || item.merge || remote[name] === undefined) continue
      if (isDrawnAlike(item, value, remote[name])) continue
      if (pass.isAsking) return true
      const edit = await this.#state.edits.get(name, pass.session.email)
      const isChanged = content(value) !== known && isNews(item, value, known)
      if (isChanged && !isEdit(value, known, edit)) return true
    }
    return false
  }

  #isUnsent({ record }: Pass, name: string, value: unknown, edit?: Edit): boolean {
    const item = this.#items.item(name)
    return (
      item !== undefined &&
      value !== undefined &&
      isUnsent(item, value, { edit, known: record.known[name], refused: record.refused[name] })
    )
  }

  /** An item as it is stored, with the edit recorded for it: read together, as a save writes them. */
  #look(name: string, email: string) {
    return exclusively(`sync:${name}`, async () => ({
      edit: await this.#state.edits.get(name, email),
      value: (await this.#items.read())[name],
    }))
  }

  /** Notes what is still in place here, so long after it was written that browser sync has it by now. */
  async #noteCommitted(pass: Pass): Promise<void> {
    const local = await this.#items.read()
    const { known, uncommitted = {} } = pass.record
    const { at } = pass
    if (at === undefined) return
    const next = { ...uncommitted }
    for (const [name, since] of Object.entries(uncommitted)) {
      if (since === undefined || content(local[name]) !== known[name]) continue
      if (since === 'heard') next[name] = at
      else if (at - since >= COMMITTED_AFTER_MS) next[name] = undefined
    }
    if (content(next) !== content(uncommitted)) await this.#save(pass, { uncommitted: next })
  }

  async #pass(
    read: boolean,
    choice: FirstSignInChoiceValue | undefined,
    asked: boolean,
  ): Promise<void> {
    const { signal } = this.#controller
    try {
      const session = await this.#account.session()
      if (session) await this.#lock(() => this.#sync(session, signal, read, choice, asked))
    } catch (error) {
      if (!(error instanceof Stopped) && !signal.aborted) this.#retryLater()
    }
  }

  /** Reads the account and writes here what changed there. */
  async #pull(pass: Pass, choice?: FirstSignInChoiceValue): Promise<void> {
    const local = await this.#items.read()
    const { known, tag } = pass.record
    // An older value has come back over a newer one, which an unchanged answer would leave.
    const stale = Object.entries(local).some(([name, value]) => isBehind(value, known[name]))
    // A first sign-in is settled by both sides as they are.
    const isFull =
      tag === undefined || stale || !pass.settled || !(await this.#billing.read(pass.session.email))
    await this.#save(pass, { checkedAt: this.#now(), hasAnswered: false })
    const response = await this.#request(
      pass,
      '/v1/sync',
      isFull ? {} : { headers: { 'if-none-match': `"${tag}"` } },
    )
    if (response.status === 304) return this.#save(pass, { hasAnswered: true })
    const snapshot: unknown = response.ok ? await response.json() : null
    if (!isRecord(snapshot) || !isRecord(snapshot.items) || typeof snapshot.rev !== 'number') {
      throw new Error('The account could not be read')
    }
    await this.#check(pass)
    await this.#billing.receive(this.#account, pass.session, snapshot)
    const { icons } = snapshot
    await this.#save(pass, {
      hasAnswered: true,
      icons: Array.isArray(icons)
        ? icons.flatMap((name) => iconIdOf(String(name)) ?? [])
        : undefined,
      seen: snapshot.rev,
    })
    const remote: SyncValues = {}
    for (const [name, item] of Object.entries(snapshot.items)) {
      if (this.#items.item(name) && isRecord(item)) remote[name] = item.value
    }
    if (!pass.settled && !(await this.#settle(pass, remote, choice))) return

    for (const [name, value] of Object.entries(remote)) await this.#pullItem(pass, name, value)
    await this.#save(pass, {
      known: Object.fromEntries(
        Object.entries(pass.record.known).filter(([name]) => name in remote),
      ),
      // Read again in full when something is still to be stored.
      tag: pass.rejected.size === 0 && typeof snapshot.tag === 'string' ? snapshot.tag : undefined,
    })
  }

  /**
   * Stores the account's icons that a Layout names and that are missing here. One that cannot be had
   * or stored holds nothing else up: it is asked for again by the passes after this one.
   */
  async #pullIcons(pass: Pass, layout: unknown): Promise<void> {
    const here = await this.#items.icons.ids()
    const missing = (pass.record.icons ?? []).filter(
      (id) => !here.includes(id) && !pass.missingIcons.has(id) && isIconNamed(layout, id),
    )
    for (const id of missing) {
      let item: unknown
      try {
        const response = await this.#request(pass, `/v1/sync/${iconName(id)}`)
        if (response.status === 404) {
          await this.#save(pass, { icons: pass.record.icons?.filter((other) => other !== id) })
          continue
        }
        item = await response.json()
      } catch (error) {
        if (error instanceof Stopped || pass.signal.aborted) throw error
        // The others would most likely fail too, each after as long a wait.
        for (const other of missing) pass.missingIcons.add(other)
        return
      }
      const { arriving, fetched = [] } = pass.record
      if (arriving) await this.#save(pass, { fetched: [...new Set([...fetched, id])] })
      await this.#check(pass)
      const result = await this.#items.icons.write(
        id,
        isRecord(item) ? item.value : undefined,
        pass.signal,
      )
      if (result === 'rejected') pass.missingIcons.add(id)
    }
  }

  async #pullItem(pass: Pass, name: string, value: unknown): Promise<void> {
    const { email } = pass.session
    const { known } = pass.record
    const written = pass.at ?? 'heard'
    // Planned from what is stored now, and planned again when that is no longer what is replaced.
    for (;;) {
      const { edit, value: mine } = await this.#look(name, email)
      const local = mine === undefined ? {} : { [name]: mine }
      const edits = edit ? { [name]: edit } : {}
      const plan = planPull(this.#items, local, { [name]: value }, known, edits)
      if (!(name in plan)) {
        if (content(value) === known[name]) return
        if (content(mine) !== content(value)) return this.#agree(pass, name, value, 'heard')
        // The same is here already. If this browser did not write it, it came by browser sync.
        return this.#agree(pass, name, value, edit ? written : undefined)
      }
      if (this.#items.item(name)?.namesIcons) {
        // From here on no clean-up takes an icon it names, so what is missing now is all of it.
        await this.#items.icons.exclusively(() =>
          this.#save(pass, { arriving: content(plan[name]) }),
        )
        await this.#pullIcons(pass, plan[name])
      }
      let result = await this.#write(pass, name, plan[name], mine)
      if (result === 'rejected' && (await this.#dropFetched(pass))) {
        result = await this.#write(pass, name, plan[name], mine)
      }
      if (result === 'changed') continue
      // What is here is still the older one, and must not look like a change to send.
      if (result === 'rejected') pass.rejected.add(name)
      if (result !== 'saved') return
      if (edit) await this.#state.edits.drop(name, edit)
      return this.#agree(pass, name, value, written)
    }
  }

  /**
   * Sends what the account has not had. An item that merges goes only on top of what was just read,
   * so nothing the account gained is lost. Says whether the account's own is to be taken for one,
   * and whether anything was sent.
   */
  async #push(pass: Pass, hasRead: boolean): Promise<{ pulls: boolean; sent: boolean }> {
    const outcome = { pulls: false, sent: false }
    const { email } = pass.session
    for (const name of Object.keys(await this.#items.read())) {
      const { edit: recorded, value } = await this.#look(name, email)
      const item = this.#items.item(name)
      const known = pass.record.known[name]
      const edit = isEdit(value, known, recorded) ? recorded : undefined
      if (!this.#isUnsent(pass, name, value, edit)) {
        if (content(value) === known) {
          if (recorded) await this.#state.edits.drop(name, recorded)
          if (item?.namesIcons && (await this.#sendIcons(pass, value))) outcome.sent = true
        }
        continue
      }
      if (pass.rejected.has(name) || (item?.merge && !hasRead)) continue

      const { tookAt } = pass.record
      const isEarly = tookAt !== undefined && this.#now() - tookAt < LATE_ARRIVALS_MS
      if (item?.namesIcons && (edit || !isEarly)) await this.#sendIcons(pass, value)
      let result: Sent
      if (edit) {
        const { base, id, replaced } = edit
        result = await this.#send(pass, name, value, { edit: { base, id, replaced } })
        if (result === 'sent' || result === 'old') await this.#state.edits.drop(name, edit)
      } else if (item?.merge) {
        result = await this.#send(pass, name, value)
      } else if (isEarly) {
        // This may be the page this browser had, come after the account's was taken in its place.
        result = item?.arranged?.(value)
          ? await this.#send(pass, name, value, { dryRun: true })
          : 'old'
        if (result === 'new') {
          await this.#check(pass)
          await this.#state.saveChoice(email, 'needs-choice')
          pass.settled = false
          return outcome
        }
      } else {
        result = await this.#sendArrival(pass, name, value)
      }
      if (result === 'old') {
        // As if this were what both sides had last: the account's is then the change to take.
        await this.#save(pass, {
          known: { ...pass.record.known, [name]: content(value) },
          tag: undefined,
          uncommitted: { ...pass.record.uncommitted, [name]: 'heard' },
        })
      }
      if (result === 'sent') outcome.sent = true
      else if (result !== 'refused') outcome.pulls = true
    }
    return outcome
  }

  /** Records a save of the page's own as an edit, while someone is signed in. */
  async #recordEdit(name: string, saved: unknown, before: unknown): Promise<void> {
    const session = await this.#account.session()
    if (!session) return
    const { email } = session
    const { known, seen } = (await this.#state.read(email)).record
    const now = this.#now()
    await this.#state.edits.record(name, { before, email, known: known[name], now, saved, seen })
  }

  async #request(pass: Pass, path: string, init: RequestInit = {}): Promise<Response> {
    await this.#check(pass)
    const bounded = () => AbortSignal.any([pass.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)])
    const response = await this.#account.send(pass.session.token, path, {
      ...init,
      signal: bounded(),
    })
    const date = Date.parse(response.headers.get('date') ?? '')
    if (!Number.isNaN(date)) pass.at = date
    // The device is pending, or no longer: the account client finds out which.
    if (response.status === 403) await this.#account.refresh(bounded())
    if (response.status === 401 || response.status === 403) throw new Stopped()
    if (response.status >= 500 || response.status === 408 || response.status === 429) {
      throw new Error(`The server answered ${response.status}`)
    }
    return response
  }

  /** Leaves a retry that is already waiting as it is, so that only the retries space out. */
  #retryLater(): void {
    if (this.#retryTimer !== undefined) return
    const minutes = RETRY_MINUTES[Math.min(this.#retries, RETRY_MINUTES.length - 1)]!
    this.#retries += 1
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = undefined
      void this.#run({ read: true })
    }, minutes * 60_000)
  }

  /** Runs a pass. While one is running, what asks for more is answered by one pass after it. */
  #run({ read = false } = {}): Promise<void> {
    if (!this.#started) return Promise.resolve()
    this.#clearSend()
    this.#queued = true
    this.#reads ||= read
    this.#running ??= this.#runQueued()
    return this.#running
  }

  async #runQueued(): Promise<void> {
    while (this.#queued) {
      const { asked, choice, reads } = {
        asked: this.#asked,
        choice: this.#choice,
        reads: this.#reads,
      }
      this.#queued = false
      this.#asked = false
      this.#choice = undefined
      this.#reads = false
      const agreed = this.#agreed
      await this.#pass(reads, choice, asked)
      if (asked) this.#askedAgreed = this.#agreed > agreed
    }
    this.#running = null
  }

  async #save(pass: Pass, change: Partial<SyncRecord>): Promise<void> {
    await this.#check(pass)
    pass.record = { ...pass.record, ...change }
    await this.#state.saveRecord(pass.record)
  }

  async #send(pass: Pass, name: string, value: unknown, mark: Mark = {}): Promise<Sent> {
    const response = await this.#request(pass, `/v1/sync/${name}`, {
      body: JSON.stringify({ value, ...mark }),
      method: 'PUT',
    })
    const { notKept = [], refused } = pass.record
    const answer: unknown = await response.json().catch(() => null)
    const { changed, error, rev } = isRecord(answer) ? answer : {}
    if (response.ok) {
      if (mark.dryRun && changed !== false) return 'new'
      // What came by browser sync is there already.
      await this.#agree(pass, name, value, mark.edit && (pass.at ?? 'heard'), {
        notKept: notKept.filter((other) => other !== name),
        ...(typeof rev === 'number' && { seen: rev }),
      })
      return 'sent'
    }
    if (error === 'already_taken' || error === 'held_before') return 'old'
    // Too large, not valid, or older than the account's: the same again would be refused again.
    await this.#save(pass, {
      notKept: response.status === 404 ? [...notKept, name] : notKept,
      refused: { ...refused, [name]: content(value) },
    })
    return response.status === 409 ? 'newer' : 'refused'
  }

  /**
   * Sends what came by browser sync. If the account has held it before, only its place in browser
   * sync can tell whether it is old: it is later than the account's if it came over that here. But
   * Chrome lets a value it downloads win over a write it has not uploaded, so what this browser wrote
   * must have been in place for long. It was if a pass has seen it so. It is also taken to have been
   * after enough time, if this is a page that was here before, as what Chrome brings then was not.
   */
  async #sendArrival(pass: Pass, name: string, value: unknown): Promise<Sent> {
    const known = pass.record.known[name]
    const since = pass.record.uncommitted?.[name]
    const over = known === undefined ? undefined : await contentHash(known)
    if (since === undefined) return this.#send(pass, name, value, { over })

    const result = await this.#send(pass, name, value)
    if (result !== 'old' || since === 'heard' || pass.at === undefined) return result
    const wasHere = pass.record.was?.[name]?.includes(await contentHash(content(value)))
    return wasHere && pass.at - since >= COMMITTED_AFTER_MS
      ? this.#send(pass, name, value, { over })
      : result
  }

  /**
   * Sends the icons a Layout names that the account has not, before the Layout itself. One that the
   * server will not have holds nothing else up. Says whether any was sent.
   */
  async #sendIcons(pass: Pass, layout: unknown): Promise<boolean> {
    let hasSent = false
    const here = await this.#items.icons.ids()
    for (const id of here) {
      const { icons, known, refusedIcons = {} } = pass.record
      // A server that says nothing of icons keeps none.
      if (!icons) return hasSent
      if (icons.includes(id) || !isIconNamed(layout, id)) continue
      const value = await this.#items.icons.read(id)
      if (!this.#items.icons.sendable(value)) continue
      const now = await contentHash(content([[...icons].sort(), known.layout, layout]))
      if (refusedIcons[id] === now) continue

      const response = await this.#request(pass, `/v1/sync/${iconName(id)}`, {
        body: JSON.stringify({ value }),
        method: 'PUT',
      })
      const answer: unknown = await response.json().catch(() => null)
      const { error, rev } = isRecord(answer) ? answer : {}
      const others = Object.entries(refusedIcons).filter(([o]) => o !== id && here.includes(o))
      // With other content it is there all the same, and is never edited.
      const isThere = response.ok || error === 'other_content'
      await this.#save(pass, {
        ...(isThere && { icons: [...icons, id] }),
        refusedIcons: Object.fromEntries(isThere ? others : [...others, [id, now]]),
        ...(typeof rev === 'number' && { seen: rev }),
      })
      hasSent ||= isThere
    }
    return hasSent
  }

  /** Sends once the changes have stopped for a moment. */
  #sendSoon(): void {
    if (!this.#session) return
    this.#clearSend()
    this.#sendTimer = setTimeout(() => void this.#run(), this.#sendAfterMs)
  }

  #setStatus(change: Partial<SyncStatus>): void {
    const status = { ...this.#status, ...change }
    if (content(status) === content(this.#status)) return
    this.#status = status
    for (const listener of this.#listeners) listener(status)
  }

  /**
   * The first sign-in, or another to the same account: whose page is kept, by the two sides as they are now, or a question. The side
   * that gives way then counts as what was last known on both, so that the other's items are the
   * changes, and the rest is an ordinary pull and push.
   */
  async #settle(
    pass: Pass,
    remote: SyncValues,
    choice: FirstSignInChoiceValue | undefined,
  ): Promise<boolean> {
    const { email } = pass.session
    const local = await this.#items.read()
    const { hasReturned } = pass.record
    if (hasReturned && !(await this.#hasLeft(pass, remote))) {
      await this.#save(pass, { hasReturned: undefined })
      await this.#state.saveChoice(email, 'complete')
      pass.settled = true
      return true
    }
    let action = hasReturned ? 'ask' : planFirstSignIn(this.#items, local, remote)
    if (action === 'ask') {
      if (!choice) {
        await this.#check(pass)
        await this.#state.saveChoice(email, 'needs-choice')
        return false
      }
      action = choice === 'account' ? 'download' : 'upload'
    }
    const [kept, other] = action === 'download' ? [remote, local] : [local, remote]
    const givesWay = { ...other }
    // What only the other side has goes too: what the kept page draws without it takes its place.
    for (const [name, value] of Object.entries(other)) {
      const item = this.#items.item(name)
      if (kept[name] !== undefined || !item?.arranged?.(value)) continue
      if (action === 'download') {
        const result = await this.#write(pass, name, null, value)
        if (result === 'changed' || result === 'rejected') {
          throw new Error(`The browser did not store ${name}`)
        }
      } else {
        const drawn = await item.drawn?.()
        const edit = { base: pass.record.seen, id: crypto.randomUUID() }
        if ((await this.#send(pass, name, drawn, { edit })) === 'sent')
          remote[name] = givesWay[name] = drawn
        // Nothing here can replace a newer version's, so that is taken after all.
        else delete givesWay[name]
      }
    }
    // The page that was kept by a choice is a person's; the page that gave way is nobody's any more.
    const { edits } = this.#state
    const now = this.#now()
    for (const [name, saved] of Object.entries(local)) {
      if (this.#items.item(name)?.merge) continue
      const edit = await edits.get(name, email)
      if (action === 'download' && edit) await edits.drop(name, edit)
      if (action === 'upload' && choice) {
        await edits.keep(name, { email, now, saved, seen: pass.record.seen })
      }
    }
    const { tookAt } = pass.record
    await this.#save(pass, {
      hasReturned: undefined,
      known: contents(givesWay),
      tookAt: choice === 'browser' ? undefined : action === 'download' && !choice ? now : tookAt,
      // What gives way here was in place, though nobody knows for how long. The account's never was.
      uncommitted: Object.fromEntries(
        Object.keys(other).map((name) => [
          name,
          action === 'download' ? (pass.at ?? 'heard') : 'heard',
        ]),
      ),
    })
    await this.#state.saveChoice(email, 'complete')
    pass.settled = true
    return true
  }

  /** The status is what is stored, so that every tab says the same. */
  async #showStatus(): Promise<void> {
    const turn = ++this.#turns.status
    const session = await this.#account.session()
    const stored = session && (await this.#state.read(session.email))
    if (turn !== this.#turns.status) return
    this.#setStatus({
      lastSyncedAt: stored?.record.lastSyncedAt ?? null,
      needsChoice: stored?.choice === 'needs-choice',
    })
  }

  async #sync(
    session: Session,
    signal: AbortSignal,
    read: boolean,
    choice: FirstSignInChoiceValue | undefined,
    asked: boolean,
  ): Promise<void> {
    await this.#check({ session, signal })
    const stored = await this.#state.read(session.email)
    const pass: Pass = {
      isAsking: stored.choice === 'needs-choice',
      missingIcons: new Set(),
      record: stored.record,
      rejected: new Set(),
      session,
      settled: stored.choice === 'complete' && !stored.record.hasReturned,
      signal,
    }
    const { checkedAt = 0, hasAnswered = true } = pass.record
    const elapsed = this.#now() - checkedAt
    // Below 0 when the clock was moved back.
    const isDue = asked || elapsed < 0 || elapsed >= READ_EVERY_MS
    const local = await this.#items.read()
    // Read for the sake of `#push`, unless the server has just failed to answer.
    const merges = Object.entries(local).some(
      ([name, value]) => this.#items.item(name)?.merge && this.#isUnsent(pass, name, value),
    )
    const pulls = pass.settled
      ? (read && isDue) || (merges && hasAnswered)
      : choice !== undefined || (read && isDue)
    if (!pass.settled && !pulls) return

    try {
      if (!pass.settled) this.#setStatus({ syncing: true })
      if (pulls) await this.#pull(pass, choice)
      if (!pass.settled) return
      await this.#noteCommitted(pass)
      const pushed = await this.#push(pass, pulls)
      if (!pass.settled) return
      if (pushed.pulls) await this.#pull(pass)
      for (const [name, value] of Object.entries(await this.#items.read())) {
        if (this.#items.item(name)?.namesIcons) await this.#pullIcons(pass, value)
      }
      if (pass.rejected.size > 0 || pass.missingIcons.size > 0) return this.#retryLater()
      if (pulls || pushed.pulls) this.#clearRetry()
      if ((pulls || pushed.pulls || pushed.sent) && (await this.#hasAgreed(pass))) {
        await this.#save(pass, { lastSyncedAt: this.#now() })
        this.#agreed += 1
      }
    } finally {
      this.#setStatus({ syncing: false })
    }
  }

  async #syncAsked(): Promise<'failed' | 'synced' | 'too-soon'> {
    const askedAt = this.#now()
    const since = askedAt - this.#askedAt
    // Below 0 when the clock was moved back.
    if (since >= 0 && since < SYNC_NOW_EVERY_MS) return 'too-soon'
    this.#askedAt = askedAt
    this.#asked = true
    this.#askedAgreed = false
    await this.#run({ read: true })
    await this.#showStatus()
    return this.#askedAgreed ? 'synced' : 'failed'
  }

  async #write(pass: Pass, name: string, value: unknown, from: unknown) {
    await this.#check(pass)
    return this.#items.item(name)!.write(value, from, pass.signal)
  }
}

const isSame = (a: Session | null, b: Session | null): boolean =>
  a?.email === b?.email && a?.token === b?.token

export const syncClient = new SyncClient({ account })

/** Keeps the signed-in account in sync while the page is open. Returns what stops it. */
export const startSync = (): (() => void) => syncClient.start()

/** Subscribe a component to the state of the account sync. */
export function useSyncStatus(): SyncStatus {
  const [status, setStatus] = useState(syncClient.status)
  useEffect(() => {
    setStatus(syncClient.status)
    return syncClient.subscribe(setStatus)
  }, [])
  return status
}
