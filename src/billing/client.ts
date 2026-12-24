import { browser } from 'wxt/browser'
import { storage } from 'wxt/utils/storage'

import type { AccountClient } from '@/account/account'
import { sameSession } from '@/account/session'
import { manifestCache } from '@/photos/storage'
import type { ItemStorage } from '@/storage/guard'

import { getPaidSwitch } from './offer'
import { capabilities, type Capabilities } from './shared/capabilities'
import { type Entitlement, NO_ENTITLEMENT } from './shared/entitlement'
import type { PlanId } from './shared/plans'
import { createBillingStorage, isRecord } from './storage'

export type BillingError =
  | 'already-subscribed'
  | 'network'
  | 'no-billing-profile'
  | 'pending-device'
  | 'selling-off'
  | 'signed-out'
  | 'too-many-tries'
  | 'unavailable'
export type BillingResult = { error: BillingError; ok: false } | { ok: true }
type Pending = { email: string; kind: 'checkout' | 'portal'; until: number }
const PENDING_MS = 30 * 60_000

export type BillingState = {
  capabilities: Capabilities | null
  checkout: { waiting: boolean }
  entitlement: Entitlement | null
  offer: { manage: boolean; upgrade: boolean }
  preview: boolean
  /** Whether the rest is about an account: false for nobody signed in, who has no plan either. */
  signedIn: boolean
}

export const unknownBilling: BillingState = {
  capabilities: null,
  checkout: { waiting: false },
  entitlement: null,
  offer: { manage: false, upgrade: false },
  preview: false,
  signedIn: false,
}

/** Internal controller. Pages use useBilling; sync only hands fields to the local store. */
export class BillingClient {
  get state() {
    return this.#state
  }
  #account
  #expires: ReturnType<typeof setTimeout> | undefined
  #kept
  #listeners = new Set<() => void>()
  #opening: Promise<BillingResult> | undefined
  #pending
  #pendingValue: Pending | null = null
  #poll: ReturnType<typeof setTimeout> | undefined
  #refreshing: Promise<BillingResult> | undefined
  #started = false
  #state = unknownBilling
  #store
  #turn = 0
  #waitedAt = 0
  #waiting = new Set<symbol>()

  constructor({
    account,
    storage: store = storage,
  }: {
    account: AccountClient
    storage?: ItemStorage
  }) {
    this.#account = account
    this.#store = store
    this.#kept = createBillingStorage(store)
    this.#pending = store.defineItem<Pending | null>('local:checkoutPending', { fallback: null })
  }

  openPortal = () => this.#open('portal', {})

  /** An answer that cannot be had changes nothing: the last good one stays. */
  refresh = (): Promise<BillingResult> => {
    if (!this.#refreshing)
      this.#refreshing = this.#refresh().finally(() => {
        this.#refreshing = undefined
      })
    return this.#refreshing
  }

  start = () => {
    this.#started = true
    document.addEventListener('visibilitychange', this.#visibility)
    const stops = [
      this.#account.watchSession(() => void this.#look()),
      this.#kept.watch(() => void this.#look()),
      this.#pending.watch(() => void this.#look()),
      manifestCache.watch(() => void this.#look()),
    ]
    void this.#look()
    return () => {
      stops.forEach((stop) => stop())
      this.#turn += 1
      this.#started = false
      this.#waiting.clear()
      clearTimeout(this.#expires)
      this.#stopPoll()
      document.removeEventListener('visibilitychange', this.#visibility)
    }
  }
  startCheckout = (plan: PlanId) => this.#open('checkout', { plan })

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  /** One dialog registers interest and releases it on closing or unmounting. */
  watchCheckout = () => {
    const id = Symbol()
    if (this.#waiting.size === 0) this.#waitedAt = Date.now()
    this.#waiting.add(id)
    if (this.#canPoll()) void this.refresh()
    this.#schedulePoll()
    return () => {
      this.#waiting.delete(id)
      if (this.#waiting.size === 0) this.#stopPoll()
    }
  }

  async #back() {
    await this.#look()
    if (this.#pendingValue) await this.refresh()
  }

  #canPoll() {
    return (
      this.#started &&
      this.#waiting.size > 0 &&
      this.#pendingValue?.kind === 'checkout' &&
      this.#pendingValue.until > Date.now() &&
      document.visibilityState !== 'hidden' &&
      Date.now() - this.#waitedAt < 3 * 60_000
    )
  }

  async #isPending() {
    const stored = await this.#store.getItem<{ email: string; token?: string }>('local:account')
    const state = this.#account.state
    return !!stored?.token && state.status === 'pending-device' && state.email === stored.email
  }

  async #look() {
    const turn = ++this.#turn
    const session = await this.#account.session()
    const kept = session ? await this.#kept.read(session.email) : null
    const open = await getPaidSwitch()
    const pendingCheckout = await this.#pending.getValue()
    if (turn !== this.#turn) return
    if (!session) await this.#kept.clear()
    if (turn !== this.#turn) return
    const pending = await this.#isPending()
    if (turn !== this.#turn) return
    const entitlement = session ? (kept?.entitlement ?? null) : pending ? null : NO_ENTITLEMENT
    const allows = entitlement ? capabilities(entitlement, new Date()) : null
    const preview = kept?.preview ?? false
    const waiting =
      !!session &&
      pendingCheckout?.email === session.email &&
      pendingCheckout.until > Date.now() &&
      (pendingCheckout.kind === 'portal' || !allows?.paid)
    this.#pendingValue = waiting ? pendingCheckout : null
    clearTimeout(this.#expires)
    if (waiting && this.#started)
      this.#expires = setTimeout(() => void this.#look(), pendingCheckout.until - Date.now())
    if (!waiting) this.#stopPoll()
    else this.#schedulePoll()
    this.#state = {
      capabilities: allows,
      checkout: { waiting: waiting && pendingCheckout.kind === 'checkout' },
      entitlement,
      offer: {
        manage: entitlement?.plan === 'monthly' || entitlement?.plan === 'yearly',
        upgrade: !!allows && !allows.paid && (open || preview),
      },
      preview,
      signedIn: !!session,
    }
    this.#listeners.forEach((listener) => listener())
    if (pendingCheckout && !waiting) await this.#pending.removeValue()
  }

  async #noSession(): Promise<BillingResult> {
    return { error: (await this.#isPending()) ? 'pending-device' : 'signed-out', ok: false }
  }

  #open(kind: Pending['kind'], body: object): Promise<BillingResult> {
    if (this.#opening) return this.#opening
    this.#opening = this.#openOnce(kind, body).finally(() => {
      this.#opening = undefined
    })
    return this.#opening
  }
  async #openOnce(kind: Pending['kind'], body: object): Promise<BillingResult> {
    const session = await this.#account.session()
    if (!session) return this.#noSession()
    let response: Response
    try {
      response = await this.#account.send(session.token, `/v1/billing/${kind}`, {
        body: JSON.stringify(body),
        method: 'POST',
      })
    } catch {
      return { error: 'network', ok: false }
    }
    const value: unknown = await response.json().catch(() => null)
    if (!sameSession(await this.#account.session(), session))
      return { error: 'signed-out', ok: false }
    if (!response.ok) return { error: billingError(response.status, value), ok: false }
    if (!isRecord(value) || !stripeAddress(value.url)) return { error: 'unavailable', ok: false }
    try {
      await browser.tabs.create({ url: value.url })
    } catch {
      return { error: 'unavailable', ok: false }
    }
    if (!sameSession(await this.#account.session(), session))
      return { error: 'signed-out', ok: false }
    await this.#pending.setValue({ email: session.email, kind, until: Date.now() + PENDING_MS })
    await this.#look()
    return { ok: true }
  }

  async #refresh(): Promise<BillingResult> {
    const session = await this.#account.session()
    if (!session) return this.#noSession()
    let result: BillingResult = { ok: true }
    try {
      const response = await this.#account.send(session.token, '/v1/me')
      const value: unknown = await response.json().catch(() => null)
      if (!sameSession(await this.#account.session(), session))
        return { error: 'signed-out', ok: false }
      if (!response.ok) result = { error: billingError(response.status, value), ok: false }
      else {
        if (isRecord(value) && value.pending === true) {
          if (sameSession(await this.#account.session(), session)) await this.#kept.clear()
          await this.#account.refresh()
          result = { error: 'pending-device', ok: false }
        } else {
          await this.#kept.receive(this.#account, session, value)
          const pending = await this.#pending.getValue()
          if (
            pending?.email === session.email &&
            pending.kind === 'portal' &&
            sameSession(await this.#account.session(), session)
          )
            await this.#pending.removeValue()
        }
      }
    } catch {
      result = { error: 'network', ok: false }
    }
    await this.#look()
    return result
  }

  #schedulePoll() {
    if (this.#poll !== undefined || !this.#canPoll()) return
    const elapsed = Date.now() - this.#waitedAt
    const delay = elapsed < 30_000 ? 3_000 : 15_000
    this.#poll = setTimeout(
      () => {
        this.#poll = undefined
        if (this.#canPoll()) void this.refresh().then(() => this.#schedulePoll())
      },
      Math.min(delay, 3 * 60_000 - elapsed),
    )
  }

  #stopPoll() {
    clearTimeout(this.#poll)
    this.#poll = undefined
  }

  #visibility = () => {
    if (document.visibilityState === 'hidden') this.#stopPoll()
    else void this.#back()
  }
}

function stripeAddress(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      (url.hostname === 'stripe.com' || url.hostname.endsWith('.stripe.com'))
    )
  } catch {
    return false
  }
}

function billingError(status: number, value: unknown): BillingError {
  if (status === 401) return 'signed-out'
  if (status === 429) return 'too-many-tries'
  const errors: Record<string, BillingError> = {
    already_subscribed: 'already-subscribed',
    device_limit: 'pending-device',
    no_billing_profile: 'no-billing-profile',
    selling_off: 'selling-off',
  }
  return (
    (isRecord(value) && typeof value.error === 'string' && errors[value.error]) || 'unavailable'
  )
}
