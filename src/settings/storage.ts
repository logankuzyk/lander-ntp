import * as v from 'valibot'

import { defineGuardedItem, type ItemStorage } from '@/storage/guard'
import { syncedShapes } from '@/sync/shapes'

import { DEFAULT_SETTINGS, type Settings } from './schema'

/**
 * The shape the page reads. Fonts stay loose: fontStack falls back for one it doesn't know,
 * as happens when another device is on a newer version. Loose at the top for the same reason:
 * a block that device added is kept, so saving from here doesn't take it away.
 */
const SettingsSchema = v.omit(syncedShapes.settings.schema, ['v'])

/**
 * Settings in any other shape get the defaults: those stored by 0.1.1, which kept a flat
 * `frequency` and favourite sites, and any a newer version has changed. Nothing is migrated;
 * a block added since is filled in with its defaults. Settings with no `v`, as 0.2.x stored
 * them, are version 1; a `v` that is there is kept, so a newer version's stays on what is drawn
 * (and is never written over: see the guard below).
 */
export const currentSettings = (value: unknown): Settings => {
  const parsed = v.safeParse(SettingsSchema, value)
  if (!parsed.success) return DEFAULT_SETTINGS
  return {
    v: 1,
    ...parsed.output,
    // Settings stored by 0.2.x predate the weather widget: they keep everything else and get
    // its defaults.
    weather: parsed.output.weather ?? DEFAULT_SETTINGS.weather,
  } as Settings
}

/** Synced by the browser, so settings follow you between devices. */
export function createSettingsItem(store?: ItemStorage) {
  // No WXT version or migrations: the version is `v`, in the value, where every device sees it.
  // A save never goes over settings that a newer version wrote.
  const guarded = defineGuardedItem<Settings>({
    check: currentSettings,
    fallback: DEFAULT_SETTINGS,
    key: 'sync:settings',
    storage: store,
    version: DEFAULT_SETTINGS.v,
  })

  return {
    fallback: DEFAULT_SETTINGS,
    getValue: async (): Promise<Settings> => (await guarded.read()).value,
    key: guarded.key,
    onSave: guarded.onSave,
    /** The settings, and whether a newer version wrote them, which makes them read-only. */
    read: guarded.read,
    /** Store settings pulled from an account, which are not an edit made on this page. */
    setRemoteValue: guarded.writeRaw,
    /** Throws a `NewerVersionError`, writing nothing, when the stored settings are newer. */
    setValue: (value: Settings): Promise<void> => guarded.write(value),
    watch: (callback: (value: Settings | null, newer?: boolean) => void): (() => void) =>
      guarded.watch((read) => (read ? callback(read.value, read.newer) : callback(null))),
  }
}

export const settingsItem = createSettingsItem()
