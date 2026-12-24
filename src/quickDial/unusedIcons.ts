import { storage } from 'wxt/utils/storage'

import type { ItemStorage } from '@/storage/guard'
import { isIconNamed } from '@/sync/shapes'
import { accountLayouts } from '@/sync/state'

import { createIcons, type Icons, icons as pageIcons } from './iconStorage'

const PREFIX = 'icon:'

/**
 * How long an icon goes unused before it is deleted. An upload and the Layout that names it are two
 * items, which sync can bring to another device one after the other, and a Widget removed in one tab
 * can be put back there while others open: neither takes near a day.
 */
export const UNUSED_MS = 24 * 60 * 60 * 1000

/** In place of a time, for an icon that was let go of and stays for the account's sake alone. */
const RELEASED = 0

/** Clears away the icons of one browser that nothing uses. */
export function createUnusedIcons(store: ItemStorage = storage, icons: Icons = createIcons(store)) {
  /** When this device first saw each icon that nothing uses, by its id. */
  const unusedSince = store.defineItem<Record<string, number>>('local:unusedIcons', {
    fallback: {},
  })
  /** The account's Layout may be taken here at any time, and its icons are not to be missing then. */
  const isNamedByAccount = async (id: string) =>
    (await accountLayouts(store)).some((layout) => isIconNamed(layout, id))

  /**
   * Deletes an icon that was replaced or whose Widget is gone for good, unless the stored Layout still
   * names it: the change may be waiting to be saved, or have been undone elsewhere. One that is left
   * is `pruneIcons`' to clear away. One that only the account's Layout names, as when this change is
   * still to be sent, goes the first time `pruneIcons` finds that it no longer does.
   */
  const releaseIcon = (id: string): Promise<void> =>
    icons.exclusively(async () => {
      if (isIconNamed(await store.getItem('sync:layout'), id)) return
      if (!(await isNamedByAccount(id))) return icons.deleteIcon(id)
      await unusedSince.setValue({ ...(await unusedSince.getValue()), [id]: RELEASED })
    })

  /** Deletes the icons nothing has used for a day, such as one whose tab closed with Undo still up. */
  const pruneIcons = async (now = Date.now()): Promise<void> => {
    const { layout, ...items } = await store.snapshot('sync')
    const unnamed = Object.keys(items)
      .filter((key) => key.startsWith(PREFIX))
      .map((key) => key.slice(PREFIX.length))
      .filter((id) => !isIconNamed(layout, id))
    const before = await unusedSince.getValue()
    const after: Record<string, number> = {}
    for (const id of unnamed) {
      if (await isNamedByAccount(id)) {
        if (before[id] === RELEASED) after[id] = RELEASED
        continue
      }
      // A clock that has gone back starts the day again.
      const since = Math.min(before[id] ?? now, now)
      // Asks for the Layout again: one that names the icon may have been saved since.
      if (now - since >= UNUSED_MS) await releaseIcon(id)
      else after[id] = since
    }
    if (JSON.stringify(after) !== JSON.stringify(before)) await unusedSince.setValue(after)
  }

  return { pruneIcons, releaseIcon, unusedSince }
}

export const { pruneIcons, releaseIcon, unusedSince } = createUnusedIcons(storage, pageIcons)
