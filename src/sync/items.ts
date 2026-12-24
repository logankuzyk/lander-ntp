import { storage } from 'wxt/utils/storage'

import { deriveLayout, storedLayout } from '@/layout/slots'
import { createLayoutItem } from '@/layout/storage'
import { createOnboardingItem } from '@/onboarding/storage'
import { DEFAULT_SETTINGS, type Settings } from '@/settings/schema'
import { createSettingsItem } from '@/settings/storage'
import { type ItemStorage, NewerVersionError } from '@/storage/guard'
import { createWriteQueue, type SaveResult } from '@/storage/writeQueue'

import { content } from './planning'
import { hasNewerVersion, type SyncedItemKey, syncedShapes } from './shapes'

/** Raw stored values by the item's name, which is its key in browser sync. */
export type SyncValues = Record<string, unknown>

/** What the account sync knows of one item. */
export type SyncedItem = {
  /** Whether a stored value makes this an arranged page. Without it the item never does. */
  arranged?: (value: unknown) => boolean
  /** What the page draws while nothing is stored, as it would be stored. */
  drawn?: () => Promise<unknown>
  /** For an item that takes what both sides have; `first` wins where they cannot both be kept. */
  merge?: (first: unknown, second: unknown) => unknown
  /** Whether this version can read a value, so it may be sent. */
  sendable: (value: unknown) => boolean
  /** Writes an account's value through the guarded item; null is for an account with none. */
  write: (value: unknown) => Promise<SaveResult>
}

export type SyncedItems = {
  item: (name: string) => SyncedItem | undefined
  /** What is stored now, by name. An item with nothing stored is not in it. */
  read: () => Promise<SyncValues>
  watch: (callback: () => void) => () => void
}

/** What an item adds to its shared shape: see `syncedShapes`. */
type Registered = Omit<SyncedItem, 'sendable' | 'write'> & {
  /** Read when nothing is stored in browser sync. */
  fallback?: () => Promise<unknown>
  save: (value: unknown) => Promise<void>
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
export function createSyncedItems(store: ItemStorage = storage): SyncedItems {
  const layout = createLayoutItem(store)
  const onboarding = createOnboardingItem(store)
  const settings = createSettingsItem(store)

  const registered: Record<SyncedItemKey, Registered> = {
    layout: {
      arranged: () => true,
      drawn: async () => storedLayout(deriveLayout(await settings.getValue())),
      save: (value) => (value === null ? layout.removeValue() : layout.setRemoteValue(value)),
    },
    onboarding: {
      // A new install's record is on this device alone until the welcome is answered.
      fallback: onboarding.getValue,
      merge: mergeOnboarding,
      save: (value) => onboarding.setRemoteValue(unversioned(value)),
    },
    settings: {
      arranged: (value) => content(value) !== content(DEFAULT_SETTINGS),
      drawn: settings.getValue,
      save: (value) => settings.setValue({ v: 1, ...(value ?? DEFAULT_SETTINGS) } as Settings),
    },
  }

  const names = Object.keys(registered) as SyncedItemKey[]
  const items = new Map<string, SyncedItem>(
    names.map((name) => {
      const { arranged, drawn, merge, save } = registered[name]
      const shape = syncedShapes[name]
      const queue = createWriteQueue(save, (error) => error instanceof NewerVersionError)
      const sendable = (value: unknown) => shape.check(value).ok
      // A newer version is kept as it is, and the page draws it read-only.
      const isNewer = (value: unknown) =>
        isRecord(value) && hasNewerVersion(value, shape.version) && Number.isSafeInteger(value.v)
      const write = async (value: unknown): Promise<SaveResult> =>
        value === null || sendable(value) || isNewer(value) ? queue.save(value) : 'refused'
      return [name, { arranged, drawn, merge, sendable, write }]
    }),
  )

  return {
    item: (name) => items.get(name),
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
