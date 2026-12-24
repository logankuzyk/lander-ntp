import { storage } from 'wxt/utils/storage'

import {
  defineGuardedItem,
  exclusively,
  type ItemStorage,
  NewerVersionError,
} from '@/storage/guard'
import { createWriteQueue } from '@/storage/writeQueue'
import { iconIdOf, iconName, syncedIcon } from '@/sync/shapes'

export type StoredIcon = { [key: string]: unknown; data: string; v: 1 }
const EMPTY: StoredIcon = { data: '', v: 1 }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const hasData = (raw: unknown): raw is Record<string, unknown> & { data: string } =>
  isRecord(raw) && syncedIcon.check({ data: raw.data }).ok

export function checkIcon(raw: unknown): StoredIcon {
  if (!isRecord(raw)) return EMPTY
  return { ...raw, data: hasData(raw) ? raw.data : '', v: 1 }
}

const newId = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return [...bytes].map((byte) => (byte % 36).toString(36)).join('')
}

/** The uploaded Quick dial icons of one browser, each a synced item of its own. */
export function createIcons(store: ItemStorage = storage) {
  const items = new Map<string, ReturnType<typeof makeItem>>()
  function makeItem(id: string) {
    const guarded = defineGuardedItem<StoredIcon>({
      check: checkIcon,
      fallback: EMPTY,
      key: `sync:${iconName(id)}`,
      storage: store,
      unreadable: (raw) => !hasData(raw),
      version: syncedIcon.version,
    })
    const queue = createWriteQueue<StoredIcon | null>(
      (value) => (value === null ? guarded.remove() : guarded.write(value)),
      (error) => error instanceof NewerVersionError,
    )
    const write = async (value: StoredIcon) => {
      const result = await queue.save(value)
      if (result === 'refused') throw new NewerVersionError(guarded.key)
      if (result !== 'saved') throw new Error('The icon could not be saved.')
    }
    const remove = () => queue.save(null)
    return {
      /** Remove an icon that was pulled from an account, until `signal`. */
      dropRemoteValue: (signal?: AbortSignal) => guarded.remove(() => !signal?.aborted),
      fallback: guarded.fallback,
      getValue: async () => (await guarded.read()).value,
      key: guarded.key,
      read: guarded.read,
      remove,
      /** Store an icon pulled from an account, as it is, only where there is none and until `signal`. */
      setRemoteValue: (value: unknown, signal?: AbortSignal) =>
        guarded.writeRaw(value, (stored) => stored === null && !signal?.aborted),
      setValue: write,
      watch: (callback: (value: StoredIcon | null, newer?: boolean) => void) =>
        guarded.watch((read) => callback(read?.value ?? null, read?.newer)),
      write,
    }
  }

  /** The guarded synced item for one Quick dial icon. */
  const iconItem = (id: string) => {
    let item = items.get(id)
    if (!item) {
      item = makeItem(id)
      items.set(id, item)
    }
    return item
  }

  return {
    /** Removes an icon after no Widget or Undo notice refers to it. */
    deleteIcon: async (id: string): Promise<void> => {
      const result = await iconItem(id).remove()
      if (result === 'saved') items.delete(id)
      if (result === 'rejected') throw new Error('The icon could not be deleted.')
    },
    /** Runs what decides by the Layouts which icons stay, or says that one is to come, by itself. */
    exclusively: <T>(run: () => Promise<T>): Promise<T> => exclusively('sync:icons', run),
    iconItem,
    /** The ids of the icons that are stored here. */
    ids: async (): Promise<string[]> =>
      Object.keys(await store.snapshot('sync')).flatMap((name) => iconIdOf(name) ?? []),
    /** Stores an icon as a new item; an existing item is never edited in place. */
    saveIcon: async (data: string): Promise<string> => {
      if (!hasData({ data })) throw new TypeError('The icon data is not small enough to sync.')
      const id = newId()
      await iconItem(id).setValue({ data, v: 1 })
      return id
    },
  }
}

export type Icons = ReturnType<typeof createIcons>

export const icons = createIcons()
export const { deleteIcon, iconItem, saveIcon } = icons
