import { createContext } from 'preact'
import { useContext, useEffect, useState } from 'preact/hooks'
import { storage } from 'wxt/utils/storage'

import { createBillingStorage, isRecord } from '@/billing/storage'
import { exclusively, type ItemStorage } from '@/storage/guard'
import { createSyncState } from '@/sync/state'

import config from './config'
import { requestSignInConsent, signInConsented } from './consent'

export type Device = {
  browser: string
  createdAt: string
  current: boolean
  id: string
  lastUsedAt: string
  os: string
}

export type AccountNotice = 'none' | 'paused-no-consent' | 'signed-out-elsewhere'

export type AccountState =
  | {
      devices: Device[]
      email: string
      /** How many have to be signed out before this one is let in, where the server says. */
      mustRemove?: number
      notice: AccountNotice
      status: 'pending-device'
    }
  | { devices?: Device[]; email: string; notice: AccountNotice; status: 'signed-in' }
  | { notice: AccountNotice; status: 'signed-out' }

export type AccountError =
  | 'billing-unavailable'
  | 'consent-refused'
  | 'http-error'
  | 'invalid-response'
  | 'network-error'
  | 'signed-out'
  | 'too-many-tries'
  | 'wrong-code'

export type AccountResult<T = undefined> =
  { error: AccountError; ok: false } | { ok: true; value: T }
type RequestResult =
  { error: AccountError; ok: false } | { ok: true; response: Response; value: unknown }

type StoredAccount = { email: string; staleToken?: string; token?: string }

/** Who this browser is signed in as, for the requests made as them. */
export type Session = { email: string; token: string }

const signedOut = (): AccountState => ({ notice: 'none', status: 'signed-out' })
const signedOutElsewhere = (): AccountState => ({
  notice: 'signed-out-elsewhere',
  status: 'signed-out',
})
const json = (value: unknown): string => JSON.stringify(value)

type AccountClientOptions = {
  fetch?: typeof globalThis.fetch
  storage?: ItemStorage
}

export class AccountClient {
  get state(): AccountState {
    return this.#state
  }
  #billing
  #fetch: typeof globalThis.fetch
  /** The tokens of sign-ins that were given up, until the server has ended them. */
  #givenUp
  #initialized = false
  #item
  #listeners = new Set<(state: AccountState) => void>()
  /** The token of a device that must wait for a place, which may not sync. */
  #pendingToken: string | null = null
  #state = signedOut()
  #syncState

  constructor({
    fetch = (...args) => globalThis.fetch(...args),
    storage: store = storage,
  }: AccountClientOptions = {}) {
    this.#billing = createBillingStorage(store)
    this.#fetch = fetch
    this.#item = store.defineItem<StoredAccount | null>('local:account', { fallback: null })
    this.#givenUp = store.defineItem<string[]>('local:given-up-sessions', { fallback: [] })
    this.#syncState = createSyncState(store)
  }

  async deleteAccount(): Promise<AccountResult> {
    const guard = await this.#consentGuard()
    if (!guard.ok) return guard
    const result = await this.#authorized('/v1/account', { method: 'DELETE' })
    if (result.ok) {
      // The account first: with no one signed in, a sync still running writes no more of its state.
      await this.#item.setValue(null)
      await this.#billing.clear()
      await this.#syncState.clear()
      this.#setState(signedOut())
    }
    return result.ok ? { ok: true, value: undefined } : result
  }

  async devices(): Promise<AccountResult<Device[]>> {
    const guard = await this.#consentGuard()
    if (!guard.ok) return guard
    const result = await this.#authorized('/v1/devices')
    if (!result.ok) return result
    if (typeof result.value !== 'object' || result.value === null) {
      return { error: 'invalid-response', ok: false }
    }
    const devices = (result.value as { devices?: unknown }).devices
    if (!Array.isArray(devices)) return { error: 'invalid-response', ok: false }
    if (this.#state.status === 'signed-in')
      this.#setState({ ...this.#state, devices: devices as Device[] })
    return { ok: true, value: devices as Device[] }
  }

  async initialize(): Promise<void> {
    if (!this.#initialized) {
      this.#initialized = true
      document.addEventListener('visibilitychange', this.#visibilityHandler)
    }
    await this.refresh()
  }

  /**
   * Loads the stored account from the server, which says whether this device is pending. A caller
   * that gives up with `signal` changes nothing.
   */
  async refresh(signal?: AbortSignal): Promise<void> {
    const stored = await this.#item.getValue()
    if (stored && !(await signInConsented())) {
      if (stored.token) {
        await this.#item.setValue({ email: stored.email, staleToken: stored.token })
        await this.#billing.clear()
      }
      this.#setState({ notice: 'paused-no-consent', status: 'signed-out' })
      return
    }
    if (!stored?.token) {
      await this.#billing.clear()
      // The sync client may have met the 401, before anyone looked at the Account section.
      if (this.#state.notice !== 'signed-out-elsewhere') this.#setState(signedOut())
      return
    }
    const state = await this.#load(stored.token, stored.email, signal)
    if (signal?.aborted) return
    // Signed out while it loaded: that answer is about nobody.
    if (state && (await this.#item.getValue())?.token === stored.token) {
      if (state.status === 'pending-device') await this.#billing.clear()
      this.#setState(state)
    }
  }

  async removeDevice(id: string): Promise<AccountResult> {
    const guard = await this.#consentGuard()
    if (!guard.ok) return guard
    const result = await this.#authorized(`/v1/devices/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
    if (result.ok && this.#state.status === 'pending-device') {
      await this.refresh()
    } else if (
      result.ok &&
      this.#state.status === 'signed-in' &&
      this.#state.devices?.some((device) => device.id === id && device.current)
    ) {
      await this.#item.setValue(null)
      await this.#billing.clear()
      this.#setState(signedOut())
    } else if (result.ok && this.#state.status === 'signed-in' && this.#state.devices) {
      this.#setState({
        ...this.#state,
        devices: this.#state.devices.filter((device) => device.id !== id),
      })
    }
    return result.ok ? { ok: true, value: undefined } : result
  }

  /** Revokes the tokens kept from a sign-out, or a given up sign-in, that the server did not hear of. */
  async revokeStale(): Promise<void> {
    const staleToken = (await this.#item.getValue())?.staleToken
    if (staleToken && (await signInConsented())) await this.#revoke(staleToken)
    await this.#revokeGivenUp()
  }

  /**
   * One request with a token, answered as `fetch` answers it: it throws when the server cannot be
   * reached. A body is JSON unless its headers say otherwise. A 401 signs this browser out, if the token is still the one it is signed in with.
   */
  async send(token: string | undefined, path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers)
    if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json')
    if (token) headers.set('authorization', `Bearer ${token}`)
    const response = await this.#fetch(`${config.serverUrl}${path}`, {
      ...init,
      credentials: 'omit',
      headers,
    })
    if (response.status === 401 && token) {
      const stored = await this.#item.getValue()
      if (stored?.token === token) {
        const { email, staleToken } = stored
        await this.#item.setValue(staleToken ? { email, staleToken } : null)
        await this.#billing.clear()
        this.#setState(signedOutElsewhere())
      }
    }
    return response
  }

  async sendCode(email: string): Promise<AccountResult> {
    const consent = requestSignInConsent()
    if (!(await consent)) {
      this.#setState({ notice: 'paused-no-consent', status: 'signed-out' })
      return { error: 'consent-refused', ok: false }
    }
    const result = await this.#request('/api/auth/email-otp/send-verification-otp', {
      body: json({ email, type: 'sign-in' }),
      method: 'POST',
    })
    if (!result.ok) return result
    if (
      typeof result.value !== 'object' ||
      result.value === null ||
      !('success' in result.value) ||
      result.value.success !== true
    ) {
      return { error: 'invalid-response', ok: false }
    }
    return { ok: true, value: undefined }
  }

  /** Who may sync from this browser: nobody without consent, nor while the device is pending. */
  async session(): Promise<Session | null> {
    const stored = await this.#item.getValue()
    if (!stored?.token || stored.token === this.#pendingToken) return null
    return (await signInConsented()) ? { email: stored.email, token: stored.token } : null
  }

  async signOut(): Promise<AccountResult> {
    const stored = await this.#item.getValue()
    if (!stored?.token) {
      await this.#billing.clear()
      this.#setState(signedOut())
      return { ok: true, value: undefined }
    }
    const guard = await this.#consentGuard()
    if (!guard.ok) return guard
    // Out of use before the server is asked, so every tab stops syncing at once.
    await this.#item.setValue({ email: stored.email, staleToken: stored.token })
    await this.#billing.clear()
    this.#setState(signedOut())
    const result = await this.#revoke(stored.token, stored.staleToken)
    if (!result.ok && result.error === 'signed-out') this.#setState(signedOutElsewhere())
    return result.ok ? { ok: true, value: undefined } : result
  }

  subscribe(listener: (state: AccountState) => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /** Signs in. Given up with `signal`, the session is ended again and never becomes this browser's. */
  async verify(email: string, code: string, signal?: AbortSignal): Promise<AccountResult> {
    const guard = await this.#consentGuard()
    if (!guard.ok) return guard
    const result = await this.#request('/api/auth/sign-in/email-otp', {
      body: json({ email, otp: code }),
      method: 'POST',
    })
    if (!result.ok) return result
    if (typeof result.value !== 'object' || result.value === null) {
      return { error: 'invalid-response', ok: false }
    }
    const data = result.value as { token?: unknown; user?: { email?: unknown } }
    const token =
      typeof data.token === 'string' ? data.token : result.response.headers.get('set-auth-token')
    const signedInEmail = typeof data.user?.email === 'string' ? data.user.email : email
    if (!token) return { error: 'invalid-response', ok: false }
    if (signal?.aborted) return this.#discard(token)

    await this.revokeStale()
    // Before it is stored, as it says whether the device is pending, which must not sync.
    const state = await this.#load(token, signedInEmail)
    if (signal?.aborted) return this.#discard(token)
    if (!state) {
      this.#setState(signedOutElsewhere())
      return { error: 'signed-out', ok: false }
    }
    const before = await this.#item.getValue()
    if (before?.email !== signedInEmail || state.status === 'pending-device')
      await this.#billing.clear()
    await this.#syncState.startFor(signedInEmail)
    if (signal?.aborted) return this.#discard(token)
    const staleToken = before?.staleToken
    await this.#item.setValue({
      email: signedInEmail,
      token,
      ...(staleToken && staleToken !== token && { staleToken }),
    })
    if (signal?.aborted) {
      // Given up during that very write.
      if ((await this.#item.getValue())?.token === token) await this.#item.setValue(before)
      // Another tab may have asked with it.
      await this.#billing.clear()
      return this.#discard(token)
    }
    this.#setState(state)
    return { ok: true, value: undefined }
  }

  /** Calls back whenever `session()` may have changed, in this tab or another. */
  watchSession(callback: () => void): () => void {
    const unwatch = this.#item.watch(callback)
    const unsubscribe = this.subscribe(callback)
    return () => {
      unwatch()
      unsubscribe()
    }
  }

  async #authorized(path: string, init: RequestInit = {}): Promise<AccountResult<unknown>> {
    const stored = await this.#item.getValue()
    if (!stored?.token) return { error: 'signed-out', ok: false }
    return this.#request(path, { ...init, token: stored.token })
  }

  async #changeGivenUp(change: (tokens: string[]) => string[]): Promise<void> {
    await exclusively('lander-given-up-sessions', async () => {
      await this.#givenUp.setValue(change(await this.#givenUp.getValue()))
    })
  }

  async #consentGuard(): Promise<AccountResult> {
    if (await signInConsented()) return { ok: true, value: undefined }
    const stored = await this.#item.getValue()
    if (stored?.token) {
      await this.#item.setValue({ email: stored.email, staleToken: stored.token })
      await this.#billing.clear()
    }
    this.#setState({ notice: 'paused-no-consent', status: 'signed-out' })
    return { error: 'consent-refused', ok: false }
  }

  /**
   * Ends a session that was given up as it was made, at the next chance if not now. It is kept apart
   * from the account, which may be a later sign-in's by then.
   */
  async #discard(token: string): Promise<AccountResult> {
    await this.#changeGivenUp((tokens) => [...tokens, token])
    await this.#revokeGivenUp()
    return { error: 'signed-out', ok: false }
  }

  /**
   * The state of a token's account, or null when the server no longer takes the token. When the
   * server cannot say, it stays as it was, or is signed in as `email`: only a 401 signs out.
   */
  async #load(token: string, email: string, signal?: AbortSignal): Promise<AccountState | null> {
    const result = await this.#request('/v1/me', { signal, token })
    if (!result.ok && result.error === 'signed-out') return null
    const me = (result.ok && result.value ? result.value : {}) as {
      email?: unknown
      pending?: unknown
    }
    if (typeof me.pending !== 'boolean') {
      return this.#state.status !== 'signed-out' && this.#state.email === email
        ? this.#state
        : { email, notice: 'none', status: 'signed-in' }
    }
    const actualEmail = typeof me.email === 'string' ? me.email : email
    this.#pendingToken = me.pending ? token : null
    if (!me.pending) return { email: actualEmail, notice: 'none', status: 'signed-in' }
    const listed = await this.#request('/v1/devices', { signal, token })
    const { devices, mustRemove } = (listed.ok && listed.value ? listed.value : {}) as {
      devices?: unknown
      mustRemove?: unknown
    }
    return {
      devices: Array.isArray(devices) ? (devices as Device[]) : [],
      email: actualEmail,
      ...(typeof mustRemove === 'number' && { mustRemove }),
      notice: 'none',
      status: 'pending-device',
    }
  }

  async #request(
    path: string,
    { token, ...init }: RequestInit & { token?: string } = {},
  ): Promise<RequestResult> {
    let response: Response
    try {
      response = await this.send(token, path, init)
    } catch {
      return { error: 'network-error', ok: false }
    }
    if (response.status === 401) return { error: 'signed-out', ok: false }
    if (response.status === 429) return { error: 'too-many-tries', ok: false }
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => undefined)
      if (isRecord(body) && body.error === 'billing_unavailable') {
        return { error: 'billing-unavailable', ok: false }
      }
      return {
        error:
          response.status === 400 && path === '/api/auth/sign-in/email-otp'
            ? 'wrong-code'
            : 'http-error',
        ok: false,
      }
    }
    if (response.status === 204) return { ok: true, response, value: undefined }
    let value: unknown
    try {
      value = await response.json()
    } catch {
      value = undefined
    }
    return { ok: true, response, value }
  }

  /** Revokes a token and forgets it, or keeps it for the next chance when the server cannot. */
  async #revoke(token: string, olderToken?: string): Promise<RequestResult> {
    // An empty body, for the content type that comes with it: without one the server answers 415.
    const result = await this.#request('/api/auth/sign-out', {
      body: json({}),
      method: 'POST',
      token,
    })
    const stored = await this.#item.getValue()
    if ((result.ok || result.error === 'signed-out') && stored?.staleToken === token) {
      const kept = { ...stored, staleToken: olderToken }
      await this.#item.setValue(kept.token || kept.staleToken ? kept : null)
    }
    return result
  }

  async #revokeGivenUp(): Promise<void> {
    for (const token of await this.#givenUp.getValue()) {
      // Asked each time, as it may be taken back while one is under way.
      if (!(await signInConsented())) return
      const result = await this.#request('/api/auth/sign-out', {
        body: json({}),
        method: 'POST',
        token,
      })
      if (!result.ok && result.error !== 'signed-out') continue
      await this.#changeGivenUp((all) => all.filter((other) => other !== token))
    }
  }

  #setState(state: AccountState): void {
    this.#state = state
    for (const listener of this.#listeners) listener(state)
  }

  #visibilityHandler = () => {
    if (document.visibilityState === 'visible') void this.refresh()
  }
}

export const account = new AccountClient()

/** Fixtures provide account state without storage or requests. */
export const AccountContext = createContext<AccountState | null>(null)

/** Subscribe a Preact component to the current account state. */
export function useAccount(): AccountState {
  const fixture = useContext(AccountContext)
  const [state, setState] = useState(account.state)
  useEffect(() => {
    if (fixture) return
    void account.initialize()
    return account.subscribe(setState)
  }, [fixture])
  return fixture ?? state
}
