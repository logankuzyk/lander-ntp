import * as v from 'valibot'
import { storage } from 'wxt/utils/storage'

import { defineGuardedItem, NewerVersionError } from '@/storage/guard'
import { syncedShapes } from '@/sync/shapes'

export type Onboarding = {
  /** Ids of the news callouts that have been seen off, or never needed showing; see ./callouts. */
  dismissed: string[]
  /** False from a fresh install until the welcome has been answered. */
  welcomed: boolean
}

/** Anything in another shape counts as nothing stored. */
const current = (value: unknown): Onboarding | null => {
  if (!syncedShapes.onboarding.check(value).ok) return null
  const result = v.safeParse(syncedShapes.onboarding.schema, value)
  return result.success ? (result.output as Onboarding) : null
}

const stored = defineGuardedItem<Onboarding | null>({
  check: current,
  fallback: null,
  key: 'sync:onboarding',
  version: syncedShapes.onboarding.version,
})

/**
 * A new install's record until the welcome is answered. Kept on this device: at install the
 * synced record may not have arrived yet, and writing over it would undo it on every device.
 */
export const pendingItem = storage.defineItem<Onboarding | null>('local:onboarding', {
  fallback: null,
})

/**
 * What this person has already been shown. Synced like the settings, so a second device
 * doesn't welcome them again; the synced record wins over this device's pending one. Null
 * until the background script has seen the install or update (see ./install), and nothing is
 * shown until then.
 */
export const onboardingItem = {
  fallback: null,
  getValue: async (): Promise<Onboarding | null> =>
    (await stored.read()).value ?? current(await pendingItem.getValue()),
  /** Account pulls use the guard directly so a refusal is reported to the sync client. */
  setRemoteValue: (value: unknown): Promise<void> => stored.writeRaw(value),
  setValue: async (value: Onboarding | null): Promise<void> => {
    try {
      await stored.write(value)
    } catch (error) {
      if (!(error instanceof NewerVersionError)) throw error
    }
  },
  watch: (callback: (value: Onboarding | null) => void): (() => void) => {
    const notify = () => void onboardingItem.getValue().then(callback)
    const unwatchStored = stored.watch(notify)
    const unwatchPending = pendingItem.watch(notify)
    return () => {
      unwatchStored()
      unwatchPending()
    }
  },
}
