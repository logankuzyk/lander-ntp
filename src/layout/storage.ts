import { defineGuardedItem, type ItemStorage } from '@/storage/guard'
import { syncedShapes } from '@/sync/shapes'

import { checkLayout, isLayoutReadable, storedLayout } from './slots'
import type { Layout } from './slots'

/**
 * The Layout, synced by the browser so that it is the same on every device. One item for the
 * whole Layout, so every save is atomic. v0.2.3 never reads it. It is read as a `Layout`, with
 * everything this version does not understand kept, and stored as the `StoredLayout` that makes.
 */
export function createLayoutItem(store?: ItemStorage) {
  // A Layout of a newer version is read for what it shows and never written over (see the guard).
  // So is a value with no shape to read: nothing in it can be told, and nothing may be lost.
  // There is no Layout until the first change: then the fallback is null, and the page works one
  // out from the settings (a later change).
  const guarded = defineGuardedItem<Layout | null>({
    check: (raw) => checkLayout(raw),
    fallback: null,
    key: 'sync:layout',
    serialize: (layout) => {
      if (layout === null) throw new TypeError('There is no Layout to store')
      return storedLayout(layout)
    },
    storage: store,
    unreadable: (raw) => !isLayoutReadable(raw),
    version: syncedShapes.layout.version,
  })

  return {
    fallback: null as Layout | null,
    getValue: async (): Promise<Layout | null> => (await guarded.read()).value,
    key: guarded.key,
    /** The Layout, and whether a newer version wrote it, which makes it read-only. */
    read: guarded.read,
    /** Remove an account Layout only while the stored item is readable by this version. */
    removeValue: guarded.remove,
    /** Store a Layout pulled from an account without restamping its version or dropping unknown data. */
    setRemoteValue: (value: unknown): Promise<void> => guarded.writeRaw(value),
    /**
     * Throws a `NewerVersionError`, writing nothing, when the stored Layout is newer or cannot be
     * read.
     */
    setValue: (value: Layout | null): Promise<void> => guarded.write(value),
    watch: (callback: (value: Layout | null, newer?: boolean) => void): (() => void) =>
      guarded.watch((read) => (read ? callback(read.value, read.newer) : callback(null))),
  }
}

export const layoutItem = createLayoutItem()
