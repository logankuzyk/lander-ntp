import { browser } from 'wxt/browser'
import { storage } from 'wxt/utils/storage'

import { deleteIcon } from './iconStorage'

const PREFIX = 'icon:'

/**
 * How long an icon goes unused before it is deleted. An upload and the Layout that names it are two
 * items, which sync can bring to another device one after the other, and a Widget removed in one tab
 * can be put back there while others open: neither takes near a day.
 */
export const UNUSED_MS = 24 * 60 * 60 * 1000

/** When this device first saw each icon that nothing uses, by its id. */
export const unusedSince = storage.defineItem<Record<string, number>>('local:unusedIcons', {
  fallback: {},
})

/**
 * Whether the stored Layout names an icon. Asked of its text, so that a Widget or an option of a
 * newer version counts too; a label that happens to hold the id only keeps an icon.
 */
const isNamedIn = (layout: unknown, id: string) => (JSON.stringify(layout) ?? '').includes(id)

/**
 * Deletes an icon that was replaced or whose Widget is gone for good, unless the stored Layout still
 * names it: the change may be waiting to be saved, or have been undone elsewhere. One that is left
 * is `pruneIcons`' to clear away.
 */
export async function releaseIcon(id: string): Promise<void> {
  const { layout } = await browser.storage.sync.get('layout')
  if (!isNamedIn(layout, id)) await deleteIcon(id)
}

/** Deletes the icons nothing has used for a day, such as one whose tab closed with Undo still up. */
export async function pruneIcons(now = Date.now()): Promise<void> {
  const { layout, ...items } = await browser.storage.sync.get(null)
  const unused = Object.keys(items)
    .filter((key) => key.startsWith(PREFIX))
    .map((key) => key.slice(PREFIX.length))
    .filter((id) => !isNamedIn(layout, id))
  const before = await unusedSince.getValue()
  const after: Record<string, number> = {}
  for (const id of unused) {
    // A clock that has gone back starts the day again.
    const since = Math.min(before[id] ?? now, now)
    // Asks for the Layout again: one that names the icon may have been saved since.
    if (now - since >= UNUSED_MS) await releaseIcon(id)
    else after[id] = since
  }
  if (JSON.stringify(after) !== JSON.stringify(before)) await unusedSince.setValue(after)
}
