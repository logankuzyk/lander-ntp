import * as v from 'valibot'
import { storage } from 'wxt/utils/storage'

import { defineGuardedItem, type ItemStorage, NewerVersionError } from '@/storage/guard'
import { syncedShapes } from '@/sync/shapes'

export type Onboarding = {
  /** Ids of the news callouts that have been seen off, or never needed showing; see ./callouts. */
  dismissed: string[]
  /** False from a fresh install until the welcome has been answered. */
  welcomed: boolean
}

/** Anything in another shape counts as nothing stored. */
const current = (value: unknown): Onboarding | null => {
  const result = v.safeParse(syncedShapes.onboarding.schema, value)
  return result.success ? (result.output as Onboarding) : null
}

/**
 * A new install's record until the welcome is answered. Kept on this device: at install the
 * synced record may not have arrived yet, and writing over it would undo it on every device.
 */
const createPendingItem = (store: ItemStorage) =>
  store.defineItem<Onboarding | null>('local:onboarding', { fallback: null })

export const pendingItem = createPendingItem(storage)

/**
 * What this person has already been shown. Synced like the settings, so a second device
 * doesn't welcome them again; the synced record wins over this device's pending one. Null
 * until the background script has seen the install or update (see ./install), and nothing is
 * shown until then.
 */
export function createOnboardingItem(store: ItemStorage = storage) {
  const stored = defineGuardedItem<Onboarding | null>({
    check: current,
    fallback: null,
    key: 'sync:onboarding',
    serialize: (value, raw) => {
      const before = current(raw)
      return before && value
        ? {
            ...before,
            ...value,
            dismissed: [...new Set([...before.dismissed, ...value.dismissed])],
            welcomed: before.welcomed || value.welcomed,
          }
        : value
    },
    storage: store,
    version: syncedShapes.onboarding.version,
  })
  const pending = createPendingItem(store)

  const item = {
    fallback: null,
    getValue: async (): Promise<Onboarding | null> => (await item.read()).value,
    read: async () => {
      const read = await stored.read()
      return { ...read, value: read.value ?? current(await pending.getValue()) }
    },
    /** Account pulls use the guard directly so a refusal is reported to the sync client. */
    setRemoteValue: stored.writeRaw,
    setValue: async (value: Onboarding | null): Promise<void> => {
      try {
        await stored.write(value)
      } catch (error) {
        if (!(error instanceof NewerVersionError)) throw error
      }
    },
    watch: (callback: (value: Onboarding | null, newer: boolean) => void): (() => void) => {
      const notify = () => void item.read().then(({ newer, value }) => callback(value, newer))
      const unwatchStored = stored.watch(notify)
      const unwatchPending = pending.watch(notify)
      return () => {
        unwatchStored()
        unwatchPending()
      }
    },
  }
  return item
}

export const onboardingItem = createOnboardingItem()
