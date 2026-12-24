import * as v from 'valibot'

import { defineGuardedItem, type ItemStorage } from '@/storage/guard'
import { syncedShapes } from '@/sync/shapes'

export type Background = {
  [key: string]: unknown
  colour: string
  favouritesOnly: boolean
  kind: string
  /** Which photos cycle, as `photoChoice` reads it. None is stored until there is an own photo. */
  photos?: unknown
  v: 1
}

export const BACKGROUND_COLOURS = [
  '#ffffff',
  '#f2e8cf',
  '#a8dadc',
  '#457b9d',
  '#1d3557',
  '#e63946',
  '#f4a261',
  '#2a9d8f',
] as const

export const DEFAULT_BACKGROUND: Background = {
  colour: BACKGROUND_COLOURS[0],
  favouritesOnly: false,
  kind: 'photo',
  v: 1,
}

/** Unknown saved kinds remain intact for a newer version and behave as photos here. */
export const displayKind = (background: Background): 'colour' | 'photo' =>
  background.kind === 'colour' ? 'colour' : 'photo'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** What the page draws of a stored value: field by field, the default for what is missing or wrong. */
export function checkBackground(raw: unknown): Background {
  if (!isRecord(raw)) return DEFAULT_BACKGROUND
  const kind = typeof raw.kind === 'string' ? raw.kind : DEFAULT_BACKGROUND.kind
  return { ...v.parse(syncedShapes.background.schema, { ...raw, kind, v: 1 }), v: 1 }
}

/** The background choice, synced by the browser so that it is the same on every device. */
export function createBackgroundItem(store?: ItemStorage) {
  const guarded = defineGuardedItem<Background>({
    check: checkBackground,
    fallback: DEFAULT_BACKGROUND,
    key: 'sync:background',
    storage: store,
    unreadable: (raw) => !isRecord(raw) || typeof raw.kind !== 'string',
    version: syncedShapes.background.version,
  })

  return {
    fallback: DEFAULT_BACKGROUND,
    getValue: async (): Promise<Background> => (await guarded.read()).value,
    key: guarded.key,
    onSave: guarded.onSave,
    read: guarded.read,
    /** Go back to the default, for an account's page that has none. */
    removeValue: guarded.remove,
    /** Store a background pulled from an account, which is not an edit made on this page. */
    setRemoteValue: guarded.writeRaw,
    setValue: (value: Background): Promise<void> => guarded.write(value),
    watch: (callback: (value: Background | null, newer?: boolean) => void): (() => void) =>
      guarded.watch((read) => callback(read?.value ?? null, read?.newer)),
  }
}

export const backgroundItem = createBackgroundItem()
