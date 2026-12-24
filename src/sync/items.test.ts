import { beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { layoutItem } from '@/layout/storage'
import { DEFAULT_SETTINGS } from '@/settings/schema'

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
    await fakeBrowser.storage.sync.set({ background: { v: 1 }, layout: SYNC_LAYOUT, settings })
    expect(await syncedItems.read()).toEqual({ layout: SYNC_LAYOUT, settings })
  })

  it('reads a new install’s onboarding from this device until it is synced', async () => {
    const pending = { dismissed: ['layout'], welcomed: false }
    await fakeBrowser.storage.local.set({ onboarding: pending })
    expect(await syncedItems.read()).toEqual({ onboarding: pending })
  })

  it('knows no other item', () => {
    expect(syncedItems.item('background')).toBeUndefined()
    expect(syncedItems.item('toString')).toBeUndefined()
  })

  it('stores a newer version of any item as it is, and never says it may be sent', async () => {
    const newer = {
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

  it('gives the Layout the page draws while none is stored, without storing it', async () => {
    const drawn = await syncedItems.item('layout')!.drawn!()
    expect(drawn).toMatchObject({ v: 2, widgets: [{ slot: 'middle-centre', type: 'clock' }] })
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
