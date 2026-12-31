import { beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { DEFAULT_BACKGROUND } from '@/backdrop/storage'
import { layoutItem } from '@/layout/storage'
import { DEFAULT_SETTINGS } from '@/settings/schema'
import { LARGE_SIZE } from '@/settings/widgetSize'

import { mergeOnboarding, syncedItems } from './items'
import { SYNC_LAYOUT } from './shapes/fixtures'

const commitPulledItem = async (name: string, value: unknown) =>
  syncedItems.item(name)!.write(value, (await syncedItems.read())[name])

describe('committing an item pulled from the account', () => {
  beforeEach(async () => {
    await fakeBrowser.reset()
  })

  it('keeps every part of a pulled 0.3.0 Layout and lets the page edit it', async () => {
    await expect(commitPulledItem('layout', SYNC_LAYOUT)).resolves.toBe('saved')
    expect((await fakeBrowser.storage.sync.get('layout')).layout).toEqual(SYNC_LAYOUT)
    expect(await layoutItem.read()).toMatchObject({ newer: false })
  })

  it('writes a pulled Layout through its guarded item and leaves settings alone', async () => {
    const layout = { futureLayoutField: { kept: true }, v: 1, widgets: [] }

    await commitPulledItem('layout', layout)

    expect(await fakeBrowser.storage.sync.get(null)).toEqual({
      layout: { futureLayoutField: { kept: true }, v: 1, widgets: [] },
    })
    expect(await layoutItem.getValue()).toMatchObject({
      extra: { futureLayoutField: { kept: true } },
      widgets: [],
    })
  })

  it('preserves a cell Layout on pull and writes Slots only on its first edit', async () => {
    const cells = {
      future: true,
      v: 1,
      waiting: { clock: { showDate: true, showSeconds: false } },
      widgets: [
        { col: 5, h: 2, id: 'legacy', options: { future: true }, row: 4, type: 'clock', w: 4 },
      ],
    }
    expect(await commitPulledItem('layout', cells)).toBe('saved')
    expect((await fakeBrowser.storage.sync.get('layout')).layout).toEqual(cells)
    const layout = await layoutItem.getValue()
    expect(layout).toMatchObject({
      readOnly: false,
      widgets: [{ kind: 'known', placed: { slot: 'middle-centre' } }],
    })
    await layoutItem.setValue(layout)
    expect((await fakeBrowser.storage.sync.get('layout')).layout).toEqual({
      future: true,
      v: 2,
      waiting: cells.waiting,
      widgets: [{ id: 'legacy', options: { future: true }, slot: 'middle-centre', type: 'clock' }],
    })
  })

  it('keeps a newer pulled Layout version in storage and makes it read-only', async () => {
    const layout = { futureLayoutField: { kept: true }, v: 3, widgets: [] }

    await commitPulledItem('layout', layout)

    expect(await fakeBrowser.storage.sync.get(null)).toEqual({ layout })
    expect(await layoutItem.read()).toMatchObject({ newer: true })
  })

  it('reports a guarded conflict with a newer local Layout as refused', async () => {
    await fakeBrowser.storage.sync.set({ layout: { v: 3, widgets: [] } })

    await expect(commitPulledItem('layout', { v: 1, widgets: [] })).resolves.toBe('refused')
    expect(await fakeBrowser.storage.sync.get('layout')).toEqual({ layout: { v: 3, widgets: [] } })
  })

  it.each([
    ['settings', { ...DEFAULT_SETTINGS, v: 2 }, DEFAULT_SETTINGS],
    [
      'onboarding',
      { dismissed: ['future'], v: 2, welcomed: true },
      { dismissed: [], welcomed: true },
    ],
    [
      'onboarding',
      { dismissed: ['future'], v: 'unknown', welcomed: true },
      { dismissed: [], welcomed: true },
    ],
    ['layout', { v: 3, widgets: [] }, null],
    ['background', { colour: '#123456', v: 2 }, DEFAULT_BACKGROUND],
    ['background', { colour: '#123456', v: 1 }, null],
    ['favourites', { ids: ['future'], v: 2 }, null],
  ] as const)(
    'refuses a pull or removal over newer or unreadable %s',
    async (key, existing, incoming) => {
      await fakeBrowser.storage.sync.set({ [key]: existing })
      await expect(commitPulledItem(key, incoming)).resolves.toBe('refused')
      expect(await fakeBrowser.storage.sync.get(null)).toEqual({ [key]: existing })
    },
  )

  it('removes a readable Layout when the selected account page has none', async () => {
    await fakeBrowser.storage.sync.set({ layout: SYNC_LAYOUT })
    await expect(commitPulledItem('layout', null)).resolves.toBe('saved')
    expect(await fakeBrowser.storage.sync.get(null)).toEqual({})
  })

  it('refuses an unreadable pulled Layout without writing it', async () => {
    await expect(commitPulledItem('layout', { v: 1, widgets: 'not a list' })).resolves.toBe(
      'refused',
    )
    expect(await fakeBrowser.storage.sync.get('layout')).toEqual({})
  })
})

describe('what the registry says of each item', () => {
  it('reads the raw stored values, unknown data included, and nothing that is not stored', async () => {
    expect(await syncedItems.read()).toEqual({})
    const settings = { ...DEFAULT_SETTINGS, future: { kept: true } }
    const page = { background: { v: 1 }, favourites: { ids: [7], v: 1 }, layout: SYNC_LAYOUT }
    await fakeBrowser.storage.sync.set({ 'icon:abcdefgh': {}, 'made-up': {}, ...page, settings })
    expect(await syncedItems.read()).toEqual({ ...page, settings })
  })

  it('reads a new install’s onboarding from this device until it is synced', async () => {
    const pending = { dismissed: ['layout'], welcomed: false }
    await fakeBrowser.storage.local.set({ onboarding: pending })
    expect(await syncedItems.read()).toEqual({ onboarding: pending })
  })

  it('knows no other item', () => {
    expect(syncedItems.item('made-up')).toBeUndefined()
    expect(syncedItems.item('icon:abcdefgh')).toBeUndefined()
    expect(syncedItems.item('toString')).toBeUndefined()
  })

  it('stores a newer version of any item as it is, and never says it may be sent', async () => {
    const newer = {
      background: { v: 2 },
      favourites: { v: 2 },
      layout: { v: 3, widgets: [] },
      onboarding: { dismissed: [], v: 2, welcomed: true },
      settings: { v: 2 },
    }
    for (const [name, value] of Object.entries(newer)) {
      expect(await commitPulledItem(name, value)).toBe('saved')
      expect(syncedItems.item(name)!.sendable(value)).toBe(false)
    }
    expect(await fakeBrowser.storage.sync.get(null)).toEqual(newer)
  })

  it('stores onboarding without its version', async () => {
    await commitPulledItem('onboarding', { dismissed: [], future: true, v: 1, welcomed: true })
    expect((await fakeBrowser.storage.sync.get('onboarding')).onboarding).toEqual({
      dismissed: [],
      future: true,
      welcomed: true,
    })
  })

  it('goes back to the defaults for an account with no settings', async () => {
    await fakeBrowser.storage.sync.set({ settings: { ...DEFAULT_SETTINGS, dim: false } })
    expect(await commitPulledItem('settings', null)).toBe('saved')
    expect((await fakeBrowser.storage.sync.get('settings')).settings).toEqual(DEFAULT_SETTINGS)
  })

  it.each(['background', 'favourites'])(
    'takes the %s away for an account with none',
    async (name) => {
      await fakeBrowser.storage.sync.set({ [name]: { ids: ['a'], kind: 'colour', v: 1 } })
      expect(await commitPulledItem(name, null)).toBe('saved')
      expect(await fakeBrowser.storage.sync.get(null)).toEqual({})
    },
  )

  it.each([
    ['photos, with a colour that is remembered', { colour: '#123456', kind: 'photo' }, false],
    ['a value with nothing readable but its kind', { colour: 7, kind: 'photo' }, false],
    ['Favourites only', { favouritesOnly: true, kind: 'photo' }, true],
    ['a colour, the first one too', { colour: '#ffffff', kind: 'colour' }, true],
    ['a kind this version does not know', { kind: 'gradient' }, true],
  ])('counts a background as arranged by what the page draws: %s', (_name, value, isArranged) => {
    const background = syncedItems.item('background')!
    expect(background.arranged!({ ...value, v: 1 })).toBe(isArranged)
    expect(background.sendable({ ...value, v: 1 })).toBe(true)
  })

  it('sees two backgrounds the page draws alike as one', () => {
    const draws = syncedItems.item('background')!.draws!
    const colour = { colour: '#abcdef', favouritesOnly: false, kind: 'colour' }
    expect(draws(colour)).toBe(draws({ ...colour, colour: '#ABCDEF', favouritesOnly: true, v: 1 }))
    expect(draws(colour)).not.toBe(draws({ ...colour, colour: '#abcdee' }))
  })

  it.each([
    ['no Size, as before there was one', {}, false],
    ['Medium', { widgetSize: 1 }, false],
    ['Large', { widgetSize: LARGE_SIZE }, true],
    ['a Size this version does not know', { widgetSize: 1.61 }, true],
  ])('counts settings as arranged by their Size: %s', (_name, value, isArranged) => {
    const settings = syncedItems.item('settings')!
    const stored = { ...DEFAULT_SETTINGS, ...value }
    expect(settings.arranged!(stored)).toBe(isArranged)
    expect(settings.draws!(stored) === settings.draws!(DEFAULT_SETTINGS)).toBe(!isArranged)
  })

  it('counts favourites as arranged once there is one', () => {
    const favourites = syncedItems.item('favourites')!
    expect(favourites.arranged!({ ids: [], v: 1 })).toBe(false)
    expect(favourites.arranged!({ ids: 'none' })).toBe(false)
    expect(favourites.arranged!({ ids: ['a'], v: 1 })).toBe(true)
    expect(favourites.draws!({ ids: ['a', 'a'] })).toBe(favourites.draws!({ ids: ['a'], v: 1 }))
  })

  it('gives the Layout the page draws while none is stored, without storing it', async () => {
    const drawn = await syncedItems.item('layout')!.drawn!()
    expect(drawn).toMatchObject({ v: 2, widgets: [{ slot: 'middle-centre', type: 'clock' }] })
    expect(await fakeBrowser.storage.sync.get(null)).toEqual({})
  })
})

describe('an icon pulled from the account', () => {
  const ICON = { data: 'data:image/webp;base64,YQ==', future: 'kept', v: 1 }
  const { icons } = syncedItems

  it('is stored as it is, under a name of its own', async () => {
    expect(await icons.write('abcdefgh', ICON)).toBe('saved')
    expect(await fakeBrowser.storage.sync.get(null)).toEqual({ 'icon:abcdefgh': ICON })
    expect(await icons.ids()).toEqual(['abcdefgh'])
    expect(await icons.read('abcdefgh')).toEqual(ICON)
  })

  it('never replaces one that is there', async () => {
    await fakeBrowser.storage.sync.set({ 'icon:abcdefgh': ICON })
    expect(await icons.write('abcdefgh', { ...ICON, future: 'other' })).toBe('changed')
    expect(await icons.read('abcdefgh')).toEqual(ICON)
  })

  it('is not dropped once cancelled, even while what is stored is being read', async () => {
    await fakeBrowser.storage.sync.set({ 'icon:abcdefgh': ICON })
    const controller = new AbortController()
    const get = fakeBrowser.storage.sync.get.bind(fakeBrowser.storage.sync) as (
      keys: unknown,
    ) => Promise<Record<string, unknown>>
    vi.spyOn(fakeBrowser.storage.sync, 'get').mockImplementation(async (keys) => {
      if (JSON.stringify(keys).includes('icon:abcdefgh')) controller.abort()
      return get(keys)
    })
    await icons.drop('abcdefgh', controller.signal).catch(() => {})
    vi.restoreAllMocks()
    expect(controller.signal.aborted).toBe(true)
    expect(await icons.ids()).toEqual(['abcdefgh'])
    await icons.drop('abcdefgh')
    expect(await icons.ids()).toEqual([])
  })

  it('is not stored when it is no icon', async () => {
    expect(await icons.write('abcdefgh', { data: 'https://example.com/a.png', v: 1 })).toBe(
      'refused',
    )
    expect(await icons.write('abcdefgh', undefined)).toBe('refused')
    expect(await icons.write('ijklmnop', ICON, AbortSignal.abort())).toBe('changed')
    expect(await icons.ids()).not.toContain('ijklmnop')
    expect(await fakeBrowser.storage.sync.get(null)).toEqual({})
  })
})

describe('mergeOnboarding', () => {
  it('keeps every dismissed callout, the first side’s first, and either welcome', () => {
    expect(
      mergeOnboarding(
        { dismissed: ['weather', 'both'], welcomed: false },
        { dismissed: ['both', 'accounts'], welcomed: true },
      ),
    ).toEqual({ dismissed: ['weather', 'both', 'accounts'], welcomed: true })
  })

  it('keeps the first side’s value when they disagree on an unknown field', () => {
    expect(
      mergeOnboarding(
        { dismissed: [], futureField: 'first', welcomed: false },
        { dismissed: [], futureField: 'second', other: true, welcomed: false },
      ),
    ).toEqual({ dismissed: [], futureField: 'first', other: true, welcomed: false })
  })
})
