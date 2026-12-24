import type { SyncedItem, SyncedItems, SyncValues } from './items'

export type SyncAction = 'ask' | 'download' | 'nothing' | 'upload'

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

const itemVersion = (value: unknown): number => {
  const version = asRecord(value).v
  return typeof version === 'number' && Number.isSafeInteger(version) ? version : 1
}

/** Stable JSON for comparing stored sync values, independent of object key insertion order. */
export function canon(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canon).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).sort(([left], [right]) => (left < right ? -1 : 1))
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canon(item)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'undefined'
}

/** What a stored value says, to compare by: a missing `v` is version 1, so a `v` of 1 is left out. */
export function content(value: unknown): string {
  const { v, ...rest } = asRecord(value)
  return canon(v === 1 ? rest : value)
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
  const arranged = (values: SyncValues) =>
    Object.entries(values).some(([name, value]) => items.item(name)?.arranged?.(value))
  if (!arranged(local) && !arranged(remote)) return 'nothing'
  if (!arranged(local)) return 'download'
  if (!arranged(remote)) return 'upload'

  return Object.keys({ ...local, ...remote }).some(
    (name) => !items.item(name)?.merge && content(local[name]) !== content(remote[name]),
  )
    ? 'ask'
    : 'nothing'
}

/**
 * What to write here of the account's items. `known` is the content each had on the server when it
 * was last seen there: an item that is still that has not changed there, and one that differs from
 * it here has an unsent change, which is the later save and stays. A higher version always wins, and
 * an item that merges takes what both sides have.
 */
export function planPull(
  items: SyncedItems,
  local: SyncValues,
  remote: SyncValues,
  known: Record<string, string>,
): SyncValues {
  const pulled: SyncValues = {}
  for (const [name, value] of Object.entries(remote)) {
    const mine = local[name]
    const remoteVersion = itemVersion(value)
    const localVersion = mine === undefined ? remoteVersion : itemVersion(mine)
    if (remoteVersion < localVersion) continue
    const remoteChanged = content(value) !== known[name]
    const localChanged = mine !== undefined && content(mine) !== known[name]
    const merge = items.item(name)?.merge
    if (merge && mine !== undefined) {
      const mineIsLater = localChanged && remoteVersion === localVersion
      const merged = mineIsLater ? merge(mine, value) : merge(value, mine)
      if (content(merged) !== content(mine)) pulled[name] = merged
      continue
    }
    if (remoteVersion > localVersion || (remoteChanged && !localChanged)) pulled[name] = value
  }
  return pulled
}

/** Whether a stored value is a change the account has not had, and may be sent. */
export function isUnsent(
  item: SyncedItem,
  value: unknown,
  known: string | undefined,
  refused: string | undefined,
): boolean {
  const mine = content(value)
  if (!item.sendable(value) || mine === known || mine === refused || isBehind(value, known)) {
    return false
  }
  // Settings as they come are no news to an account that has none, and differ by the browser's language.
  return known !== undefined || item.arranged?.(value) !== false
}
