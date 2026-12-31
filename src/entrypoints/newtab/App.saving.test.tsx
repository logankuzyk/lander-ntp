import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { MANIFEST_CACHE_SHAPE, manifestCache, photoState } from '@/photos/storage'
import { DEFAULT_SETTINGS, type Settings } from '@/settings/schema'
import { settingsItem } from '@/settings/storage'
import { LARGE_SIZE } from '@/settings/widgetSize'
import { makeManifest, makePhoto, makePlace } from '@/test/fixtures'

import { App } from './App'

// The settings are one stored item, so every save carries all of them: one made from anything but
// the latest loses what it does not have. These hold storage slow and look at what it ends up with.

const SETTINGS: Settings = {
  ...DEFAULT_SETTINGS,
  clock: { enabled: true, hour12: true, showDate: false, showSeconds: false },
  weather: { ...DEFAULT_SETTINGS.weather, enabled: true, place: makePlace(), unit: 'celsius' },
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.documentElement.removeAttribute('style')
})

const seedPhotos = () =>
  manifestCache.setValue({
    data: makeManifest([makePhoto('a'), makePhoto('b')]),
    etag: null,
    fetchedAt: Date.now(),
    shape: MANIFEST_CACHE_SHAPE,
  })

const stored = async () => (await fakeBrowser.storage.sync.get('settings')).settings as Settings

/** Long enough for everything that is not held to have arrived, been drawn and been acted on. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 40)))

/** Holds the stored settings' read until `release` is called, then lets it answer as it would. */
const holdSettingsRead = () => {
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  const read = settingsItem.read.bind(settingsItem)
  vi.spyOn(settingsItem, 'read').mockImplementation(async () => {
    await held
    return read()
  })
  return release
}

/** Holds the next write of the settings until `release` is called; the ones after go as usual. */
const holdNextSave = () => {
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  const write = settingsItem.setValue.bind(settingsItem)
  const setValue = vi.spyOn(settingsItem, 'setValue').mockImplementationOnce(async (value) => {
    await held
    return write(value)
  })
  return { release, setValue }
}

const openSettings = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
  return within(await screen.findByRole('dialog', { name: 'Settings' }))
}

type Panel = Awaited<ReturnType<typeof openSettings>>

const openSection = (panel: Panel, name: string) =>
  fireEvent.click(panel.getByRole('tab', { name }))

const choose = (panel: Panel, label: string, option: string) => {
  fireEvent.click(panel.getByRole('combobox', { name: label }))
  const found = screen.queryByRole('option', { name: option })
  if (found) fireEvent.click(found)
}

describe('App, before the stored settings have arrived', () => {
  it('keeps the stored Weather when the font is changed', async () => {
    await settingsItem.setValue(SETTINGS)
    const release = holdSettingsRead()
    render(<App />)
    const panel = await openSettings()
    openSection(panel, 'General')

    choose(panel, 'Font', 'Geist')
    await settle()
    release()
    await settle()

    expect((await stored()).weather).toEqual(SETTINGS.weather)
    // And once they have, the font can be changed.
    choose(panel, 'Font', 'Geist')
    await waitFor(async () => expect((await stored()).font).toBe('geist'))
    expect((await stored()).weather).toEqual(SETTINGS.weather)
  })
  // Tags are not here: the page lists no photos, so has no Tags, until the settings are known.
  it.each<[string, string, (panel: Panel) => void, Partial<Settings>]>([
    [
      'Change photo',
      'Background',
      (panel) => choose(panel, 'Change photo', 'Every day'),
      { photos: { ...SETTINGS.photos, frequency: 'daily' } },
    ],
    [
      'Dim the photo',
      'Background',
      (panel) => fireEvent.click(panel.getByRole('switch', { name: 'Dim the photo' })),
      { dim: !SETTINGS.dim },
    ],
    ['Size', 'Widgets', (panel) => choose(panel, 'Size', 'Large'), { widgetSize: LARGE_SIZE }],
  ])('saves nothing from %s until they have', async (_, section, change, changed) => {
    await seedPhotos()
    await settingsItem.setValue(SETTINGS)
    const release = holdSettingsRead()
    render(<App />)
    const panel = await openSettings()
    openSection(panel, section)
    await settle()

    change(panel)
    await settle()
    release()
    await settle()
    expect(await stored()).toEqual(SETTINGS)

    change(panel)
    await waitFor(async () => expect(await stored()).toEqual({ ...SETTINGS, ...changed }))
  })
})

describe('App, while a settings save is in flight', () => {
  /** The page with `settings` stored, its settings open, and a change of font held on its way. */
  const withFontInFlight = async (settings: Settings) => {
    await seedPhotos()
    await photoState.setValue({ bag: ['b'], currentId: 'a', shownAt: Date.now() })
    await settingsItem.setValue(settings)
    const view = render(<App />)
    await waitFor(() => expect(view.container.querySelector('.slots')).not.toBeNull())
    const panel = await openSettings()
    await panel.findByRole('button', { name: 'Photo b' })
    openSection(panel, 'General')
    const { release, setValue } = holdNextSave()
    choose(panel, 'Font', 'Geist')
    await waitFor(() => expect(setValue).toHaveBeenCalledOnce())
    return { panel, release }
  }

  const HELD: Settings = {
    ...SETTINGS,
    photos: { ...SETTINGS.photos, frequency: 'daily', mode: 'pinned', pinnedId: 'a' },
  }

  it('keeps the new font when 24-hour time is switched', async () => {
    const { panel, release } = await withFontInFlight(SETTINGS)

    openSection(panel, 'Widgets')
    fireEvent.click(panel.getByRole('button', { name: /^Clock/ }))
    fireEvent.click(panel.getByRole('switch', { name: '24-hour time' }))
    await settle()
    release()
    await settle()

    expect(await stored()).toEqual({
      ...SETTINGS,
      clock: { ...SETTINGS.clock, hour12: false },
      font: 'geist',
    })
  })

  it('keeps the new font when → pins the next photo', async () => {
    const { release } = await withFontInFlight(HELD)

    fireEvent.click(screen.getByRole('button', { name: 'Next photo' }))
    await settle()
    release()
    await settle()

    expect(await stored()).toEqual({
      ...HELD,
      font: 'geist',
      photos: { ...HELD.photos, pinnedId: 'b' },
    })
  })

  it('keeps the new font when a photo picked from the gallery resumes cycling', async () => {
    const { panel, release } = await withFontInFlight(HELD)

    openSection(panel, 'Background')
    fireEvent.click(panel.getByRole('button', { name: 'Photo b' }))
    await settle()
    release()
    await settle()

    expect(await stored()).toEqual({
      ...HELD,
      font: 'geist',
      photos: { ...HELD.photos, mode: 'cycle' },
    })
  })
})

describe('App, when the photo moves on and no setting has to', () => {
  /** The page showing photo a with `photos` stored, and every write of the settings watched. */
  const showing = async (photos: Partial<Settings['photos']>) => {
    await photoState.setValue({ bag: ['b'], currentId: 'a', shownAt: Date.now() })
    await settingsItem.setValue({
      ...SETTINGS,
      photos: { ...SETTINGS.photos, frequency: 'daily', ...photos },
    })
    const view = render(<App />)
    await waitFor(() => expect(view.container.querySelector('.slots')).not.toBeNull())
    return vi.spyOn(settingsItem, 'setValue')
  }

  it('saves no settings when → is pressed while cycling', async () => {
    await seedPhotos()
    const setValue = await showing({})
    await settle()

    fireEvent.click(screen.getByRole('button', { name: 'Next photo' }))
    await waitFor(async () => expect((await photoState.getValue())?.currentId).toBe('b'))
    await settle()

    expect(setValue).not.toHaveBeenCalled()
  })

  it('saves no settings when a photo is picked while cycling', async () => {
    await seedPhotos()
    const setValue = await showing({})
    const panel = await openSettings()

    fireEvent.click(await panel.findByRole('button', { name: 'Photo b' }))
    await waitFor(async () => expect((await photoState.getValue())?.currentId).toBe('b'))
    await settle()

    expect(setValue).not.toHaveBeenCalled()
  })

  it('keeps the held photo when → is pressed before the photos have loaded', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    )
    const setValue = await showing({ mode: 'pinned', pinnedId: 'a' })
    await settle()

    fireEvent.click(screen.getByRole('button', { name: 'Next photo' }))
    await settle()

    expect(setValue).not.toHaveBeenCalled()
    expect((await stored()).photos.pinnedId).toBe('a')
  })
})
