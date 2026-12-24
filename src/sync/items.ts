import { storage } from 'wxt/utils/storage'

import { deriveLayout, storedLayout } from '@/layout/slots'
import { layoutItem } from '@/layout/storage'
import { onboardingItem } from '@/onboarding/storage'
import { DEFAULT_SETTINGS } from '@/settings/schema'
import { currentSettings, settingsItem } from '@/settings/storage'
import {
  ChangedError,
  type ItemStorage,
  NewerVersionError,
  type SaveListener,
} from '@/storage/guard'

import { content, hasNewerVersion, type SyncedItemKey, syncedShapes } from './shapes'

/** Raw stored values by the item's name, which is its key in browser sync. */
export type SyncValues = Record<string, unknown>

/** What the account sync knows of one item. */
export type SyncedItem = {
  /** Whether a stored value makes this an arranged page. Without it the item never does. */
  arranged?: (value: unknown) => boolean
  /** What the page draws while nothing is stored, as it would be stored. */
  drawn?: () => Promise<unknown>
  /** The content the page draws of a value, where that can be the same for different ones. */
  draws?: (value: unknown) => string
  /** For an item that takes what both sides have; `first` wins where they cannot both be kept. */
  merge?: (first: unknown, second: unknown) => unknown
  /** Whether this version can read a value, so it may be sent. */
  sendable: (value: unknown) => boolean
  /**
   * Writes an account's value through the guarded item, over `from` and nothing else; null is for an
   * account with none. Once `signal` is aborted it writes nothing.
   */
  write: (value: unknown, from: unknown, signal?: AbortSignal) => Promise<PullResult>
}

/**
 * What became of an account's value: `changed` when something else was stored meanwhile, `refused`
 * when what is stored is a newer version's, and `rejected` when the browser would not store it.
 */
export type PullResult = 'changed' | 'refused' | 'rejected' | 'saved'

export type SyncedItems = {
  item: (name: string) => SyncedItem | undefined
  /** Calls back after each save the page makes itself, of an item that does not merge. */
  onSave: (
    listener: (name: string, ...save: Parameters<SaveListener>) => Promise<void>,
  ) => () => void
  /** What is stored now, by name. An item with nothing stored is not in it. */
  read: () => Promise<SyncValues>
  watch: (callback: () => void) => () => void
}

/** What an item adds to its shared shape: see `syncedShapes`. */
type Registered = Omit<SyncedItem, 'sendable' | 'write'> & {
  /** Read when nothing is stored in browser sync. */
  fallback?: () => Promise<unknown>
  onSave?: (listener: SaveListener) => () => void
  save: (value: unknown, isStill: (stored: unknown) => boolean) => Promise<void>
}

/** The items the page saves through, whose saves are a person's edits. */
type PageItems = {
  layout: typeof layoutItem
  onboarding: typeof onboardingItem
  settings: typeof settingsItem
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const ids = (value: unknown): string[] =>
  isRecord(value) && Array.isArray(value.dismissed)
    ? value.dismissed.filter((id): id is string => typeof id === 'string')
    : []

/** Merge onboarding so every device keeps callouts already dismissed on any device. */
export function mergeOnboarding(first: unknown, second: unknown): Record<string, unknown> {
  const [mine, other] = [first, second].map((value) => (isRecord(value) ? value : {}))
  return {
    ...other,
    ...mine,
    // The first side's order, so a merge that gains nothing is the same content.
    dismissed: [...new Set([...ids(first), ...ids(second)])],
    welcomed: mine?.welcomed === true || other?.welcomed === true,
  }
}

/** Onboarding stays without its version in browser storage until one breaks the shape. */
const unversioned = (value: unknown): unknown => {
  if (!isRecord(value) || value.v !== 1) return value
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'v'))
}

/**
 * The items an account keeps in sync. This is the one place that names them: one more is a shape in
 * `syncedShapes`, which the server checks too, and an entry here.
 */
export function createSyncedItems(
  store: ItemStorage = storage,
  { layout, onboarding, settings }: PageItems = {
    layout: layoutItem,
    onboarding: onboardingItem,
    settings: settingsItem,
  },
): SyncedItems {
  const drawnSettings = (value: unknown) => content(currentSettings(value))

  const registered: Record<SyncedItemKey, Registered> = {
    layout: {
      arranged: () => true,
      drawn: async () => storedLayout(deriveLayout(await settings.getValue())),
      onSave: layout.onSave,
      save: (value, isStill) =>
        value === null ? layout.removeValue(isStill) : layout.setRemoteValue(value, isStill),
    },
    onboarding: {
      // A new install's record is on this device alone until the welcome is answered.
      fallback: onboarding.getValue,
      merge: mergeOnboarding,
      save: (value, isStill) => onboarding.setRemoteValue(unversioned(value), isStill),
    },
    settings: {
      arranged: (value) => drawnSettings(value) !== content(DEFAULT_SETTINGS),
      drawn: settings.getValue,
      draws: drawnSettings,
      onSave: settings.onSave,
      save: (value, isStill) =>
        settings.setRemoteValue({ v: 1, ...(value ?? DEFAULT_SETTINGS) }, isStill),
    },
  }

  const names = Object.keys(registered) as SyncedItemKey[]
  const items = new Map<string, SyncedItem>(
    names.map((name) => {
      const { arranged, drawn, draws, fallback, merge, save } = registered[name]
      const shape = syncedShapes[name]
      const sendable = (value: unknown) => shape.check(value).ok
      // A newer version is kept as it is, and the page draws it read-only.
      const isNewer = (value: unknown) =>
        isRecord(value) && hasNewerVersion(value, shape.version) && Number.isSafeInteger(value.v)
      const write = async (
        value: unknown,
        from: unknown,
        signal?: AbortSignal,
      ): Promise<PullResult> => {
        if (value !== null && !sendable(value) && !isNewer(value)) return 'refused'
        try {
          await save(value, (stored) => {
            // Someone may have signed out while this waited for another save of the item.
            if (signal?.aborted) return false
            return stored === null
              ? from === undefined || fallback !== undefined
              : content(stored) === content(from)
          })
          return 'saved'
        } catch (error) {
          if (error instanceof ChangedError) return 'changed'
          return error instanceof NewerVersionError ? 'refused' : 'rejected'
        }
      }
      return [name, { arranged, drawn, draws, merge, sendable, write }]
    }),
  )

  return {
    item: (name) => items.get(name),
    onSave: (listener) => {
      const stops = names.map((name) =>
        registered[name].onSave?.((saved, before) => listener(name, saved, before)),
      )
      return () => stops.forEach((stop) => stop?.())
    },
    read: async () => {
      const values = await Promise.all(
        names.map(async (name) => [
          name,
          (await store.getItem<unknown>(`sync:${name}`)) ?? (await registered[name].fallback?.()),
        ]),
      )
      return Object.fromEntries(values.filter(([, value]) => value != null)) as SyncValues
    },
    watch: (callback) => {
      const unwatch = names.map((name) => store.watch(`sync:${name}`, callback))
      return () => unwatch.forEach((stop) => stop())
    },
  }
}

export const syncedItems = createSyncedItems()
