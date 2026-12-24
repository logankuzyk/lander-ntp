import { beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { layoutItem } from '@/layout/storage'
import { DEFAULT_SETTINGS } from '@/settings/schema'

import { commitPulledItem } from './commit'
import { SYNC_LAYOUT } from './shapes/fixtures'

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
