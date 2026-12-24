// Frozen from 018e19f. Only the settings check, the onboarding check, the Slot box scale for valid v2
// Widgets, and the checks of a background, favourites and an icon.
import * as v from 'valibot'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { DEFAULT_SETTINGS } from './v0.2.3/settings'
const WEATHER_FIELDS = ['location', 'condition', 'feelsLike', 'highLow', 'sun'] as const
const FREQUENCIES = ['every-visit', '30s', '1m', '5m', '15m', '1h', '6h', '12h', 'daily'] as const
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
  // Settings stored by 0.2.x predate the weather widget: they keep everything else and get
  // its defaults.
  weather: v.optional(
    v.object({
      enabled: v.boolean(),
      fields: v.pipe(
        v.array(v.object({ id: v.picklist(WEATHER_FIELDS), shown: v.boolean() })),
        // Each field exactly once: the settings list has a row for every one.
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
    DEFAULT_SETTINGS.weather,
  ),
})

const OnboardingSchema = v.object({ dismissed: v.array(v.string()), welcomed: v.boolean() })

/** What 0.3.0 has of a stored onboarding record: null when it counts as nothing stored. */
export function readOnboarding030(value: unknown) {
  const result = v.safeParse(OnboardingSchema, value)
  return result.success ? result.output : null
}

export function read030(settings: unknown, layout: unknown) {
  const parsed = v.parse(SettingsSchema, settings)
  const { widgets } = v.parse(
    v.object({
      v: v.literal(2),
      widgets: v.array(v.object({ size: v.optional(v.picklist(['S', 'L'])) })),
    }),
    layout,
  )
  const scale = { L: 1.33, M: 1, S: 0.75 }
  return { settings: { v: 1, ...parsed }, sizes: widgets.map((w) => scale[w.size ?? 'M']) }
}

/** 0.3.0 General reads the loose settings, spreads a new Font over them and saves the whole item. */
export async function saveFont030(font: string) {
  const { settings } = await fakeBrowser.storage.sync.get('settings')
  const checked = { v: 1, ...v.parse(SettingsSchema, settings) }
  await fakeBrowser.storage.sync.set({ settings: { ...checked, font } })
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** What 0.3.0 draws of a background, or null when it would be read-only there. */
export function readBackground030(raw: unknown) {
  if (!isRecord(raw) || (raw.v ?? 1) !== 1 || typeof raw.kind !== 'string') return null
  return {
    ...raw,
    colour:
      typeof raw.colour === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.colour)
        ? raw.colour
        : '#ffffff',
    favouritesOnly: typeof raw.favouritesOnly === 'boolean' ? raw.favouritesOnly : false,
    kind: raw.kind,
    v: 1,
  }
}

/** What 0.3.0 draws of favourites, or null when they would be read-only there. */
export function readFavourites030(raw: unknown) {
  if (!isRecord(raw) || (raw.v ?? 1) !== 1) return null
  const ids = Array.isArray(raw.ids)
    ? [...new Set(raw.ids.filter((id): id is string => typeof id === 'string'))]
    : []
  return { ...raw, ids, v: 1 }
}

/** What 0.3.0 draws of an uploaded icon, or null when it draws none. */
export function readIcon030(raw: unknown): string | null {
  if (!isRecord(raw) || (raw.v ?? 1) !== 1) return null
  const { data } = raw
  return typeof data === 'string' &&
    data.length <= 6_000 &&
    /^data:image\/(?:webp|png);base64,/i.test(data) &&
    /^(?:[a-z\d+/]{4})*(?:[a-z\d+/]{2}==|[a-z\d+/]{3}=)?$/i.test(data.slice(data.indexOf(',') + 1))
    ? data
    : null
}
