// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { SYNC_LAYOUT } from './fixtures'
import {
  ICON_DATA_URL_LIMIT,
  iconIdOf,
  iconName,
  isIconNamed,
  itemBytes,
  syncedIcon,
  syncedShapes,
} from './index'

describe('synced stored shapes', () => {
  it('accepts a 0.3.0 Layout and declares its own version', () => {
    expect(syncedShapes.layout.check(SYNC_LAYOUT)).toEqual({ ok: true, v: 2 })
    expect(syncedShapes.layout.version).toBe(2)
  })

  it('checks settings stored by 0.2.3 and treats the missing version as 1', () => {
    const settings = {
      clock: { enabled: true, hour12: false, showDate: false, showSeconds: false },
      dim: true,
      font: 'system',
      photos: { frequency: 'every-visit', mode: 'cycle', pinnedId: null, tags: [] },
      weather: {
        enabled: false,
        fields: [
          { id: 'highLow', shown: true },
          { id: 'location', shown: false },
          { id: 'sun', shown: false },
          { id: 'condition', shown: false },
          { id: 'feelsLike', shown: false },
        ],
        followDevice: false,
        place: null,
        unit: 'celsius',
      },
    }

    expect(syncedShapes.settings.check(settings)).toEqual({ ok: true, v: 1 })
  })

  it('accepts unknown settings and onboarding keys so they can be kept', () => {
    const settings = {
      clock: { enabled: true, hour12: false, showDate: false, showSeconds: false },
      dim: true,
      font: 'system',
      futureSetting: { preserved: true },
      photos: { frequency: 'every-visit', mode: 'cycle', pinnedId: null, tags: [] },
    }

    expect(syncedShapes.settings.check(settings)).toEqual({ ok: true, v: 1 })
    expect(
      syncedShapes.onboarding.check({ dismissed: [], futureCallout: 2, welcomed: true }),
    ).toEqual({
      ok: true,
      v: 1,
    })
  })

  it('checks Layout shape without inspecting Widget options and keeps unknown fields', () => {
    expect(
      syncedShapes.layout.check({
        futureLayoutField: { kept: true },
        v: 1,
        widgets: [{ id: 'one', options: 'opaque future options', type: 'future-widget' }],
      }),
    ).toEqual({ ok: true, v: 1 })
  })

  it('rejects an unreadable or newer Layout shape', () => {
    expect(syncedShapes.layout.check({ v: 1 })).toEqual({ ok: false })
    expect(syncedShapes.layout.check({ v: 1, widgets: 'not a list' })).toEqual({ ok: false })
    expect(syncedShapes.layout.check({ v: 3, widgets: [] })).toEqual({ ok: false })
  })

  it('rejects values outside the current shape', () => {
    expect(syncedShapes.settings.check({ photos: 'anything' })).toEqual({ ok: false })
    expect(syncedShapes.onboarding.check({ dismissed: 'none', welcomed: true })).toEqual({
      ok: false,
    })
  })

  it('rejects versions this extension cannot read', () => {
    const settings = {
      clock: { enabled: true, hour12: false, showDate: false, showSeconds: false },
      dim: true,
      font: 'system',
      photos: { frequency: 'every-visit', mode: 'cycle', pinnedId: null, tags: [] },
    }

    expect(syncedShapes.settings.check({ ...settings, v: 2 })).toEqual({ ok: false })
    expect(syncedShapes.onboarding.check({ dismissed: [], v: 2, welcomed: true })).toEqual({
      ok: false,
    })
    expect(syncedShapes.settings.check({ ...settings, v: 0 })).toEqual({ ok: false })
    expect(syncedShapes.settings.check({ ...settings, v: 1.5 })).toEqual({ ok: false })
  })

  it('counts UTF-8 bytes for a place name in the serialized item', () => {
    const item = { place: 'Québec' }
    expect(itemBytes('settings', item)).toBe(
      8 + new TextEncoder().encode(JSON.stringify(item)).byteLength,
    )
  })

  it('takes a background or favourites the page can draw, and leaves unknown data to be kept', () => {
    const { background, favourites } = syncedShapes
    expect(background.check({ colour: 'red', future: 1, kind: 'gradient' })).toEqual({
      ok: true,
      v: 1,
    })
    expect(favourites.check({ future: 1, ids: ['a', 7] })).toEqual({ ok: true, v: 1 })
    // Which photos cycle, one that a later version may add included.
    for (const photos of ['lander', 'own', 'both', 'friends', 7]) {
      expect(background.check({ kind: 'photo', photos, v: 1 })).toEqual({ ok: true, v: 1 })
    }
    for (const value of [{ v: 1 }, { kind: 7 }, { kind: 'photo', v: 2 }, null, []]) {
      expect(background.check(value)).toEqual({ ok: false })
    }
    for (const value of [{ ids: [], v: 2 }, null, ['a']]) {
      expect(favourites.check(value)).toEqual({ ok: false })
    }
  })

  it('has room for 302 favourite photos of today’s ids in the 8,192 bytes of an item', () => {
    const bytes = (count: number) =>
      itemBytes('favourites', { ids: Array(count).fill('x'.repeat(24)), v: 1 })
    expect(bytes(302)).toBeLessThanOrEqual(8192)
    expect(bytes(303)).toBeGreaterThan(8192)
  })
})

describe('the shape of an icon', () => {
  const PREFIX = 'data:image/webp;base64,'
  const longest = PREFIX + 'A'.repeat(Math.floor((ICON_DATA_URL_LIMIT - PREFIX.length) / 4) * 4)

  it('takes a PNG or WebP data URL up to the limit, and nothing else', () => {
    expect(syncedIcon.check({ data: longest, future: 1, v: 1 })).toEqual({ ok: true, v: 1 })
    expect(syncedIcon.check({ data: 'data:image/png;base64,YQ==' })).toEqual({ ok: true, v: 1 })
    for (const data of [
      `${longest}AAAA`,
      `${PREFIX}YQ`,
      'data:image/svg+xml;base64,YQ==',
      'https://example.com/icon.png',
      7,
    ]) {
      expect(syncedIcon.check({ data, v: 1 })).toEqual({ ok: false })
    }
    expect(syncedIcon.check({ data: longest, v: 2 })).toEqual({ ok: false })
  })

  it('leaves the largest icon under the 8,192 bytes an item may have, key and JSON included', () => {
    expect(longest.length).toBeGreaterThan(ICON_DATA_URL_LIMIT - 4)
    expect(itemBytes(iconName('abcdefgh'), { data: longest, v: 1 })).toBeLessThan(6_100)
  })

  it('knows a name by the ids the extension makes', () => {
    expect(iconIdOf(iconName('abc01234'))).toBe('abc01234')
    for (const name of [
      'abcdefgh',
      'icon:abcdefg',
      'icon:abcdefghi',
      'icon:ABCDEFGH',
      'icon:../a/b/c',
    ]) {
      expect(iconIdOf(name)).toBeUndefined()
    }
  })

  it('finds an id anywhere in the text of a Layout', () => {
    const layout = { v: 9, widgets: [{ future: [{ picture: 'abcdefgh' }] }] }
    expect(isIconNamed(layout, 'abcdefgh')).toBe(true)
    expect(isIconNamed(layout, 'abcdefgi')).toBe(false)
    expect(isIconNamed(undefined, 'abcdefgh')).toBe(false)
  })
})
