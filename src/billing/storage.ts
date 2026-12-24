import { storage } from 'wxt/utils/storage'

import type { AccountClient, Session } from '@/account/account'
import type { ItemStorage } from '@/storage/guard'

import { type Entitlement, isEntitlement } from './shared/entitlement'

export type KeptEntitlement = { email: string; entitlement: Entitlement; preview: boolean }

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Local to this browser, shared by its tabs. No clock can take away a paid plan. */
export function createBillingStorage(store: ItemStorage = storage) {
  const pending = store.defineItem<unknown>('local:checkoutPending', { fallback: null })
  const item = store.defineItem<unknown>('local:entitlement', { fallback: null })
  let lastGood: KeptEntitlement | null = null
  const read = async (email: string): Promise<KeptEntitlement | null> => {
    const raw = await item.getValue()
    if (raw === null || lastGood?.email !== email) lastGood = null
    if (isRecord(raw) && raw.email === email && isEntitlement(raw.entitlement)) {
      lastGood = { email, entitlement: raw.entitlement, preview: raw.preview === true }
    }
    return lastGood
  }
  return {
    clear: async () => {
      lastGood = null
      await item.removeValue()
      await pending.removeValue()
    },
    read,
    /** Sync hands on fields without interpreting them. Check the account again after every await. */
    receive: async (account: AccountClient, session: Session, value: unknown) => {
      if (!isRecord(value) || !isEntitlement(value.entitlement)) return
      const previous = await read(session.email)
      if (!sameSession(await account.session(), session)) return
      await item.setValue({
        email: session.email,
        entitlement: value.entitlement,
        preview: typeof value.preview === 'boolean' ? value.preview : (previous?.preview ?? false),
      })
      if (!sameSession(await account.session(), session)) {
        const kept = await item.getValue()
        if (isRecord(kept) && kept.email === session.email) await item.removeValue()
      }
    },
    watch: (callback: () => void) => item.watch(callback),
  }
}

export const sameSession = (one: Session | null, other: Session) =>
  one?.token === other.token && one.email === other.email
