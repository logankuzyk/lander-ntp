import { useEffect, useState } from 'preact/hooks'

import { account, type AccountClient, type Session } from '@/account/account'
import type { ItemStorage } from '@/storage/guard'

import { createSyncedItems, type SyncedItems, type SyncValues } from './items'
import { content, contents, isBehind, isUnsent, planFirstSignIn, planPull } from './planning'
import { createSyncState, type SyncRecord } from './state'

const READ_EVERY_MS = 30_000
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
  /** Runs one at a time across every tab of the browser. */
  lock?: <T>(run: () => Promise<T>) => Promise<T>
  now?: () => number
  storage?: ItemStorage
  /** Calls back when the page is looked at again, or back online. Returns what stops it. */
  wake?: (callback: () => void) => () => void
}

/** One run of the sync, as one account. */
type Pass = {
  record: SyncRecord
  /** Set when the browser would not store something, to be tried again. */
  rejected: boolean
  session: Session
  /** Whether the first sign-in to this account is behind us. */
  settled: boolean
  signal: AbortSignal
}

/** The account is signed out, or may not sync: the pass is over, and there is nothing to retry. */
class Stopped extends Error {}

const idle: SyncStatus = { lastSyncedAt: null, needsChoice: false, syncing: false }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const webLock = <T>(run: () => Promise<T>): Promise<T> =>
  // Every browser Lander runs in has them; the test DOM has not.
  navigator.locks ? (navigator.locks.request('lander-sync', run) as Promise<T>) : run()

const whenBack = (callback: () => void) => {
  const onVisible = () => {
    if (document.visibilityState === 'visible') callback()
  }
  document.addEventListener('visibilitychange', onVisible)
  window.addEventListener('online', callback)
  return () => {
    document.removeEventListener('visibilitychange', onVisible)
    window.removeEventListener('online', callback)
  }
}

/**
 * Keeps this browser's items and the account's the same, from the first sign-in on. The page never
 * waits for it: the page draws and saves browser storage, and this follows with one pass at a time,
 * across tabs too. A pass reads what changed on the server, if it is time to, writes that through
 * the items' guarded setters, and then sends what the server is not known to have. It compares
 * content, so nothing pulled is sent back, and a change nobody sent is found by the next pass.
 */
export class SyncClient {
  get status(): SyncStatus {
    return this.#status
  }
  #account: AccountClient
  #choice: FirstSignInChoiceValue | undefined
  #controller = new AbortController()
  #items: SyncedItems
  #listeners = new Set<(status: SyncStatus) => void>()
  #lock
  #now
  /** Whether another pass is wanted, and whether it may read. */
  #queued = false
  #reads = false
  #retries = 0
  #retryTimer: ReturnType<typeof setTimeout> | undefined
  #running: Promise<void> | null = null
  #session: Session | null = null
  #state
  #status = idle
  /** Counts the looks at the session and at the status: only the latest one's answer counts. */
  #turns = { session: 0, status: 0 }
  #wake

  constructor({
    account: client,
    lock = webLock,
    now = () => Date.now(),
    storage,
    wake = whenBack,
  }: SyncClientOptions) {
    this.#account = client
    this.#items = createSyncedItems(storage)
    this.#lock = lock
    this.#now = now
    this.#state = createSyncState(storage)
    this.#wake = wake
  }

  /** Answers the question of the first sign-in, for every item at once. */
  choose(choice: FirstSignInChoiceValue): Promise<void> {
    this.#choice = choice
    return this.#run()
  }

  /** Follows whoever signs in on this page or in another tab. Returns what stops it. */
  start(): () => void {
    const stops = [
      this.#account.watchSession(() => void this.#followSession()),
      this.#items.watch(() => void this.#run()),
      this.#state.watch(() => void this.#showStatus()),
      this.#wake(() => {
        void this.#account.revokeStale()
        void this.#run({ read: true })
      }),
    ]
    void this.#account.revokeStale()
    void this.#followSession()
    return () => {
      for (const stop of stops) stop()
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

  /** Cancels what is running for the last session, and what it was going to retry. */
  #changeSession(session: Session | null): void {
    this.#session = session
    this.#controller.abort()
    this.#controller = new AbortController()
    this.#clearRetry()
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

  async #followSession(): Promise<void> {
    const turn = ++this.#turns.session
    const session = await this.#account.session()
    if (turn !== this.#turns.session || isSame(session, this.#session)) return
    this.#changeSession(session)
    void this.#showStatus()
    if (session) void this.#run({ read: true })
  }

  #isUnsent({ record }: Pass, name: string, value: unknown): boolean {
    const item = this.#items.item(name)
    return (
      item !== undefined &&
      value !== undefined &&
      isUnsent(item, value, record.known[name], record.refused[name])
    )
  }

  async #pass(read: boolean, choice: FirstSignInChoiceValue | undefined): Promise<void> {
    const { signal } = this.#controller
    try {
      const session = await this.#account.session()
      if (session) await this.#lock(() => this.#sync(session, signal, read, choice))
    } catch (error) {
      if (!(error instanceof Stopped) && !signal.aborted) this.#retryLater()
    }
  }

  /** Reads the account and writes here what changed there. */
  async #pull(pass: Pass, choice?: FirstSignInChoiceValue): Promise<void> {
    const local = await this.#items.read()
    const { known, rev } = pass.record
    // An older value has come back over a newer one, which an unchanged answer would leave.
    const stale = Object.entries(local).some(([name, value]) => isBehind(value, known[name]))
    await this.#save(pass, { checkedAt: this.#now() })
    const response = await this.#request(
      pass,
      '/v1/sync',
      rev === undefined || stale ? {} : { headers: { 'if-none-match': `"${rev}"` } },
    )
    if (response.status === 304) return
    const snapshot: unknown = response.ok ? await response.json() : null
    if (!isRecord(snapshot) || !isRecord(snapshot.items) || typeof snapshot.rev !== 'number') {
      throw new Error('The account could not be read')
    }
    const remote: SyncValues = {}
    for (const [name, item] of Object.entries(snapshot.items)) {
      if (this.#items.item(name) && isRecord(item)) remote[name] = item.value
    }
    if (!pass.settled && !(await this.#settle(pass, remote, choice))) return

    for (const [name, value] of Object.entries(remote)) {
      // Planned one at a time, against what is stored as it is written.
      const plan = planPull(
        this.#items,
        await this.#items.read(),
        { [name]: value },
        pass.record.known,
      )
      if (name in plan) {
        const result = await this.#write(pass, name, plan[name])
        if (result === 'rejected') pass.rejected = true
        // What is here is still the older one, and must not look like a change to send.
        if (result !== 'saved') continue
      }
      await this.#save(pass, { known: { ...pass.record.known, [name]: content(value) } })
    }
    await this.#save(pass, {
      known: Object.fromEntries(
        Object.entries(pass.record.known).filter(([name]) => name in remote),
      ),
      // Read again in full when something is still to be stored.
      rev: pass.rejected ? undefined : snapshot.rev,
    })
  }

  /**
   * Sends what the account has not had. An item that merges goes only on top of what was just read,
   * so nothing the account gained is lost. Says whether it has something newer, to be read.
   */
  async #push(pass: Pass, hasRead: boolean): Promise<{ newer: boolean; sent: boolean }> {
    const outcome = { newer: false, sent: false }
    for (const name of Object.keys(await this.#items.read())) {
      const value = (await this.#items.read())[name]
      if (!this.#isUnsent(pass, name, value)) continue
      if (!hasRead && this.#items.item(name)?.merge) continue
      const result = await this.#send(pass, name, value)
      if (result === 'newer') outcome.newer = true
      if (result === 'sent') outcome.sent = true
    }
    return outcome
  }

  async #request(pass: Pass, path: string, init: RequestInit = {}): Promise<Response> {
    await this.#check(pass)
    const response = await this.#account.send(pass.session.token, path, {
      ...init,
      signal: AbortSignal.any([pass.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
    })
    // The device is pending, or no longer: the account client finds out which.
    if (response.status === 403) await this.#account.refresh()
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
    this.#queued = true
    this.#reads ||= read
    this.#running ??= this.#runQueued()
    return this.#running
  }

  async #runQueued(): Promise<void> {
    while (this.#queued) {
      const { choice, reads } = { choice: this.#choice, reads: this.#reads }
      this.#queued = false
      this.#choice = undefined
      this.#reads = false
      await this.#pass(reads, choice)
    }
    this.#running = null
  }

  async #save(pass: Pass, change: Partial<SyncRecord>): Promise<void> {
    await this.#check(pass)
    pass.record = { ...pass.record, ...change }
    await this.#state.saveRecord(pass.record)
  }

  async #send(pass: Pass, name: string, value: unknown): Promise<'newer' | 'refused' | 'sent'> {
    const response = await this.#request(pass, `/v1/sync/${name}`, {
      body: JSON.stringify({ value }),
      method: 'PUT',
    })
    const sent = content(value)
    if (response.ok) {
      await this.#save(pass, {
        known: { ...pass.record.known, [name]: sent },
        refused: { ...pass.record.refused, [name]: undefined },
      })
      return 'sent'
    }
    // Too large, not valid, or older than the account's: the same again would be refused again.
    await this.#save(pass, { refused: { ...pass.record.refused, [name]: sent } })
    return response.status === 409 ? 'newer' : 'refused'
  }

  #setStatus(change: Partial<SyncStatus>): void {
    const status = { ...this.#status, ...change }
    if (content(status) === content(this.#status)) return
    this.#status = status
    for (const listener of this.#listeners) listener(status)
  }

  /**
   * The first sign-in: whose page is kept, by the two sides as they are now, or a question. The side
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
    let action = planFirstSignIn(this.#items, local, remote)
    if (action === 'ask') {
      if (!choice) {
        await this.#check(pass)
        await this.#state.saveChoice(email, 'needs-choice')
        return false
      }
      action = choice === 'account' ? 'download' : 'upload'
    }
    const [kept, other] = action === 'download' ? [remote, local] : [local, remote]
    // What only the other side has goes too: what the kept page draws without it takes its place.
    for (const [name, value] of Object.entries(other)) {
      const item = this.#items.item(name)
      if (kept[name] !== undefined || !item?.arranged?.(value)) continue
      if (action === 'download') {
        const result = await this.#write(pass, name, null)
        if (result === 'rejected') throw new Error(`The browser would not store ${name}`)
      } else {
        const drawn = await item.drawn?.()
        if ((await this.#send(pass, name, drawn)) === 'sent') remote[name] = drawn
      }
    }
    await this.#save(pass, { known: contents(other) })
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
  ): Promise<void> {
    await this.#check({ session, signal })
    const stored = await this.#state.read(session.email)
    const pass: Pass = {
      record: stored.record,
      rejected: false,
      session,
      settled: stored.choice === 'complete',
      signal,
    }
    const { checkedAt = 0, lastSyncedAt = 0 } = pass.record
    const elapsed = this.#now() - checkedAt
    // Below 0 when the clock was moved back.
    const isDue = elapsed < 0 || elapsed >= READ_EVERY_MS
    const local = await this.#items.read()
    // Read for the sake of `#push`, unless the server has just failed to answer.
    const merges = Object.entries(local).some(
      ([name, value]) => this.#items.item(name)?.merge && this.#isUnsent(pass, name, value),
    )
    const pulls = pass.settled
      ? (read && isDue) || (merges && lastSyncedAt >= checkedAt)
      : choice !== undefined || (read && isDue)
    if (!pass.settled && !pulls) return

    try {
      if (!pass.settled) this.#setStatus({ syncing: true })
      if (pulls) await this.#pull(pass, choice)
      if (!pass.settled) return
      const { newer, sent } = await this.#push(pass, pulls)
      if (newer) await this.#pull(pass)
      if (pass.rejected) return this.#retryLater()
      if (pulls || newer) this.#clearRetry()
      if (pulls || newer || sent) await this.#save(pass, { lastSyncedAt: this.#now() })
    } finally {
      this.#setStatus({ syncing: false })
    }
  }

  async #write(pass: Pass, name: string, value: unknown) {
    await this.#check(pass)
    return this.#items.item(name)!.write(value)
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
