import * as v from 'valibot'

import { FREQUENCIES } from '../../photos/rotation'
import { WEATHER_FIELDS } from '../../settings/weatherFields'

export { canon, content } from './content'

const SettingsSchema = v.looseObject({
  clock: v.object({
    enabled: v.boolean(),
    hour12: v.boolean(),
    showDate: v.boolean(),
    showSeconds: v.boolean(),
  }),
  dim: v.boolean(),
  font: v.string(),
  photos: v.object({
    frequency: v.picklist(FREQUENCIES),
    mode: v.picklist(['cycle', 'pinned']),
    pinnedId: v.nullable(v.string()),
    tags: v.array(v.string()),
  }),
  v: v.optional(v.number()),
  weather: v.optional(
    v.object({
      enabled: v.boolean(),
      fields: v.pipe(
        v.array(v.object({ id: v.picklist(WEATHER_FIELDS), shown: v.boolean() })),
        v.check(
          (fields) =>
            fields.length === WEATHER_FIELDS.length &&
            new Set(fields.map(({ id }) => id)).size === WEATHER_FIELDS.length,
        ),
      ),
      followDevice: v.boolean(),
      place: v.nullable(
        v.object({ latitude: v.number(), longitude: v.number(), name: v.string() }),
      ),
      unit: v.picklist(['celsius', 'fahrenheit']),
    }),
  ),
})

const OnboardingSchema = v.looseObject({
  dismissed: v.array(v.string()),
  v: v.optional(v.number()),
  welcomed: v.boolean(),
})

// The shared check stays at the Layout boundary: Widget definitions and their options belong
// to the extension, so a future Widget's opaque options must travel through unchanged.
const LayoutSchema = v.looseObject({
  v: v.optional(v.number()),
  waiting: v.optional(v.record(v.string(), v.unknown())),
  widgets: v.array(v.unknown()),
})

// What is stored may be partial or wrong in a field, and the page then draws the default for it. That
// is no reason to turn the item away: it is `v.fallback` here, for the page and the server alike.
const BackgroundSchema = v.looseObject({
  colour: v.fallback(v.pipe(v.string(), v.regex(/^#[0-9a-fA-F]{6}$/)), '#ffffff'),
  favouritesOnly: v.fallback(v.boolean(), false),
  // A kind this version does not know is kept.
  kind: v.string(),
  // Which photos cycle. One this version does not know is kept, and `photoChoice` counts it as none.
  photos: v.optional(v.unknown()),
  v: v.optional(v.number()),
})

const FavouritesSchema = v.looseObject({
  ids: v.fallback(
    v.pipe(
      v.array(v.unknown()),
      v.transform((ids) => [...new Set(ids.filter((id) => typeof id === 'string'))]),
    ),
    [],
  ),
  v: v.optional(v.number()),
})

/** The most characters an icon's data URL may have, so that the whole item stays under 8,192 bytes. */
export const ICON_DATA_URL_LIMIT = 6_000

const IconSchema = v.looseObject({
  data: v.pipe(
    v.string(),
    v.maxLength(ICON_DATA_URL_LIMIT),
    v.regex(
      /^data:image\/(?:webp|png);base64,(?:[a-z\d+/]{4})*(?:[a-z\d+/]{2}==|[a-z\d+/]{3}=)?$/i,
    ),
  ),
  v: v.optional(v.number()),
})

// Cell Layouts travel unchanged; the extension converts them on its first edit.
const ITEM_VERSIONS = {
  background: 1,
  favourites: 1,
  icon: 1,
  layout: 2,
  onboarding: 1,
  settings: 1,
} as const

type ShapeCheck = { ok: false } | { ok: true; v: number }

/** Whether this item carries a numeric version newer than the one the caller understands. */
export const hasNewerVersion = (value: unknown, supportedVersion: number): boolean =>
  typeof value === 'object' &&
  value !== null &&
  'v' in value &&
  typeof value.v === 'number' &&
  value.v > supportedVersion

const check = (schema: v.GenericSchema, value: unknown, supportedVersion: number): ShapeCheck => {
  if (!v.safeParse(schema, value).success) return { ok: false }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { ok: false }
  const version = 'v' in value ? value.v : undefined
  const itemVersion = version ?? 1
  return typeof itemVersion === 'number' &&
    Number.isSafeInteger(itemVersion) &&
    itemVersion >= 1 &&
    itemVersion <= supportedVersion
    ? { ok: true, v: itemVersion }
    : { ok: false }
}

/** Pure shape checks shared by the extension and the sync server. */
export const syncedShapes = {
  background: {
    check: (value: unknown): ShapeCheck => check(BackgroundSchema, value, ITEM_VERSIONS.background),
    key: 'background',
    merges: false,
    schema: BackgroundSchema,
    version: ITEM_VERSIONS.background,
  },
  favourites: {
    check: (value: unknown): ShapeCheck => check(FavouritesSchema, value, ITEM_VERSIONS.favourites),
    key: 'favourites',
    // The later save wins, as a merge would bring back the ones that were removed.
    merges: false,
    schema: FavouritesSchema,
    version: ITEM_VERSIONS.favourites,
  },
  layout: {
    check: (value: unknown): ShapeCheck => check(LayoutSchema, value, ITEM_VERSIONS.layout),
    key: 'layout',
    merges: false,
    schema: LayoutSchema,
    version: ITEM_VERSIONS.layout,
  },
  onboarding: {
    check: (value: unknown): ShapeCheck => check(OnboardingSchema, value, ITEM_VERSIONS.onboarding),
    key: 'onboarding',
    // It only gains, from every device, so there is no old copy of it to turn away.
    merges: true,
    schema: OnboardingSchema,
    version: ITEM_VERSIONS.onboarding,
  },
  settings: {
    check: (value: unknown): ShapeCheck => check(SettingsSchema, value, ITEM_VERSIONS.settings),
    key: 'settings',
    merges: false,
    schema: SettingsSchema,
    version: ITEM_VERSIONS.settings,
  },
} as const

export type SyncedItemKey = keyof typeof syncedShapes

/**
 * A Quick dial's uploaded icon. Unlike the items above there are many, each under a random id of its
 * own, written once and never edited.
 */
export const syncedIcon = {
  check: (value: unknown): ShapeCheck => check(IconSchema, value, ITEM_VERSIONS.icon),
  version: ITEM_VERSIONS.icon,
}

const ICON_PREFIX = 'icon:'

/** An icon's name, which is its key in browser sync and on the server. */
export const iconName = (id: string): string => ICON_PREFIX + id

/** The id in an icon's name, or undefined when it is not the name of one. */
export const iconIdOf = (name: string): string | undefined =>
  /^icon:[a-z\d]{8}$/.test(name) ? name.slice(ICON_PREFIX.length) : undefined

/**
 * Whether a Layout names an icon. Asked of its text, so that a Widget or an option of a newer version
 * counts too, and nobody has to interpret one; a label that happens to hold the id only keeps an icon.
 */
export const isIconNamed = (layout: unknown, id: string): boolean =>
  (JSON.stringify(layout) ?? '').includes(id)

/** Count the UTF-8 bytes browsers store for a synced item's key and JSON value. */
export const itemBytes = (key: string, value: unknown): number =>
  new TextEncoder().encode(key + JSON.stringify(value)).byteLength
