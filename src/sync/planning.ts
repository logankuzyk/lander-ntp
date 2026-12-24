import type { Edit } from './edits'
import type { SyncedItem, SyncedItems, SyncValues } from './items'
import { content } from './shapes'

export type SyncAction = 'ask' | 'download' | 'nothing' | 'upload'

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

const itemVersion = (value: unknown): number => {
  const version = asRecord(value).v
  return typeof version === 'number' && Number.isSafeInteger(version) ? version : 1
}

export const contents = (values: SyncValues): Record<string, string> =>
  Object.fromEntries(Object.entries(values).map(([name, value]) => [name, content(value)]))

/** Whether the account is known to hold a newer version of an item than this value. */
export const isBehind = (value: unknown, known: string | undefined): boolean =>
  known !== undefined && itemVersion(JSON.parse(known)) > itemVersion(value)

/** Decide how to reconcile a browser and account on the first sign-in. */
export function planFirstSignIn(
  items: SyncedItems,
  local: SyncValues,
  remote: SyncValues,
): SyncAction {
  // By what the page draws of it, so that two ways to store one page raise no question.
  const drawn = (values: SyncValues, name: string) =>
    items.item(name)?.draws?.(values[name]) ?? content(values[name])
  const arranged = (values: SyncValues) =>
    Object.entries(values).some(([name, value]) => items.item(name)?.arranged?.(value))
  if (!arranged(local) && !arranged(remote)) return 'nothing'
  if (!arranged(local)) return 'download'
  if (!arranged(remote)) return 'upload'

  return Object.keys({ ...local, ...remote }).some(
    (name) => !items.item(name)?.merge && drawn(local, name) !== drawn(remote, name),
  )
    ? 'ask'
    : 'nothing'
}

/** Whether a value is an edit made here that the server may not have had, or a take-back of one. */
export const isEdit = (value: unknown, known: string | undefined, edit: Edit | undefined) =>
  edit !== undefined &&
  edit.content === content(value) &&
  (edit.content !== known || edit.replaced.length > 0)

/**
 * What to write here of the account's items. `known` is the content each had on the server when it
 * was last seen there: an item that is still that has not changed there. One that differs from it
 * here is a change the server may not have had, and stays until the server has been asked. A higher
 * version always wins, and an item that merges takes what both sides have.
 */
export function planPull(
  items: SyncedItems,
  local: SyncValues,
  remote: SyncValues,
  known: Record<string, string>,
  edits: Record<string, Edit> = {},
): SyncValues {
  const pulled: SyncValues = {}
  for (const [name, value] of Object.entries(remote)) {
    const item = items.item(name)
    const mine = local[name]
    const remoteVersion = itemVersion(value)
    const localVersion = mine === undefined ? remoteVersion : itemVersion(mine)
    if (remoteVersion < localVersion) continue
    const remoteChanged = content(value) !== known[name]
    // What this version cannot read, it can never send: it is no change to keep the account's from.
    const localChanged =
      mine !== undefined &&
      item?.sendable(mine) === true &&
      (content(mine) !== known[name] || isEdit(mine, known[name], edits[name]))
    if (item?.merge && mine !== undefined) {
      const mineIsLater = localChanged && remoteVersion === localVersion
      const merged = mineIsLater ? item.merge(mine, value) : item.merge(value, mine)
      if (content(merged) !== content(mine)) pulled[name] = merged
      continue
    }
    if (mine !== undefined && content(mine) === content(value)) continue
    if (remoteVersion > localVersion || (remoteChanged && !localChanged)) pulled[name] = value
  }
  return pulled
}

/** Whether a stored value is a change the account has not had, and may be sent. */
export function isUnsent(
  item: SyncedItem,
  value: unknown,
  { edit, known, refused }: { edit?: Edit; known?: string; refused?: string },
): boolean {
  if (!item.sendable(value) || isBehind(value, known) || content(value) === refused) return false
  if (isEdit(value, known, edit)) return true
  if (content(value) === known) return false
  // Settings as they come are no news to an account that has none, and differ by the browser's language.
  return known !== undefined || item.arranged?.(value) !== false
}
