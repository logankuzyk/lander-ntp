import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { browser } from 'wxt/browser'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { favouritesItem } from '@/backdrop/favourites'
import { type Background, DEFAULT_BACKGROUND } from '@/backdrop/storage'
import type { SettingsStop } from '@/onboarding/callouts'
import { COPY } from '@/onboarding/copy'
import type { PhotoSettings } from '@/photos/rotation'
import type { Photo } from '@/photos/schema'
import { DEFAULT_SETTINGS, type Settings } from '@/settings/schema'
import { makePhoto } from '@/test/fixtures'
import { device, permissionEvents } from '@/test/permissions'
import { rule } from '@/test/styles'
import { BOOKMARKS_PERMISSION_REFUSAL_TEXT } from '@/widgets/Bookmarks/definition'

import { SettingsPanel } from './SettingsPanel'

const settings: Settings = {
  ...DEFAULT_SETTINGS,
  clock: { enabled: true, hour12: true, showDate: false, showSeconds: false },
  photos: { frequency: '1h', mode: 'cycle', pinnedId: null, tags: [] },
  weather: { ...DEFAULT_SETTINGS.weather, unit: 'celsius' },
}

const PHOTOS = [
  makePhoto('a', { alt: 'Waterfall', tags: [{ name: 'Water', optIn: false, slug: 'water' }] }),
  makePhoto('b', { alt: 'Tide pools', tags: [{ name: 'Beach', optIn: false, slug: 'beach' }] }),
]

const renderPanel = ({
  background = DEFAULT_BACKGROUND,
  backgroundLoaded = true,
  backgroundReadOnly = false,
  initialSection,
  overrides = {},
  photos = PHOTOS,
  readOnly = false,
}: {
  background?: Background
  backgroundLoaded?: boolean
  backgroundReadOnly?: boolean
  initialSection?: 'general' | 'permissions' | 'photos'
  overrides?: Partial<Settings>
  photos?: Photo[]
  readOnly?: boolean
} = {}) => {
  const onChange = vi.fn()
  const onBackgroundChange = vi.fn()
  const onSelectPhoto = vi.fn()
  const onPreviewColour = vi.fn()
  const onClose = vi.fn()
  const view = render(
    <SettingsPanel
      background={background}
      backgroundLoaded={backgroundLoaded}
      backgroundReadOnly={backgroundReadOnly}
      currentId="a"
      initialSection={initialSection}
      onBackgroundChange={onBackgroundChange}
      onChange={onChange}
      onClose={onClose}
      onPreviewColour={onPreviewColour}
      onSelectPhoto={onSelectPhoto}
      photos={photos}
      readOnly={readOnly}
      settings={{ ...settings, ...overrides }}
    />,
  )
  return { ...view, onBackgroundChange, onChange, onClose, onPreviewColour, onSelectPhoto }
}

const withPhotos = (changes: Partial<PhotoSettings>): Settings => ({
  ...settings,
  photos: { ...settings.photos, ...changes },
})

const openSection = (name: string) =>
  fireEvent.click(within(screen.getByRole('tablist')).getByRole('tab', { name }))

describe('SettingsPanel', () => {
  beforeEach(() => {
    permissionEvents()
    vi.spyOn(browser.permissions, 'contains').mockResolvedValue(false as never)
    vi.spyOn(browser.permissions, 'remove').mockImplementation(async () => true as never)
  })

  afterEach(() => {
    act(cleanup)
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('shows the required Storage permission on its Permissions page', async () => {
    await fakeBrowser.storage.sync.clear()
    renderPanel()

    openSection('Permissions')

    expect(await screen.findByRole('list')).toBeTruthy()
    expect(screen.getByText('Storage')).toBeTruthy()
    expect(screen.getByText('Required')).toBeTruthy()
    expect(
      screen.getByText('Keeps settings and caches on this device and in browser sync.'),
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Storage/ })).toBeNull()
  })

  it('does not show the settings update note on Permissions when stored data is newer', () => {
    renderPanel({ initialSection: 'permissions', readOnly: true })

    expect(screen.queryByText('Update Lander to change this.')).toBeNull()
    expect(screen.getByText('Storage')).toBeTruthy()
  })

  it('explains a refused Bookmarks grant and clears the explanation on retry', async () => {
    let answerRetry: (granted: boolean) => void = () => {}
    const request = vi
      .spyOn(browser.permissions, 'request')
      .mockResolvedValueOnce(false as never)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answerRetry = resolve
          }),
      )
    renderPanel({ initialSection: 'permissions' })

    const button = await screen.findByRole('button', { name: 'Grant Bookmarks' })
    fireEvent.click(button)

    const refusal = await screen.findByText('Access was denied. Press to try again.')
    expect(button.getAttribute('aria-describedby')).toBe(refusal.id)
    expect(within(button.closest('li')!).getByText('Not granted')).toBeTruthy()

    fireEvent.click(button)
    expect(request).toHaveBeenCalledTimes(2)
    expect(screen.queryByText('Access was denied. Press to try again.')).toBeNull()
    expect(button.hasAttribute('aria-describedby')).toBe(false)
    await act(async () => answerRetry(false))
  })

  it('lets the user grant and revoke Bookmarks access from Permissions', async () => {
    await fakeBrowser.storage.sync.clear()
    let granted = false
    const events = permissionEvents()
    for (const name of [
      'onChanged',
      'onChildrenReordered',
      'onCreated',
      'onImportBegan',
      'onImportEnded',
      'onMoved',
      'onRemoved',
    ] as const) {
      vi.spyOn(browser.bookmarks[name], 'addListener').mockImplementation(() => {})
      vi.spyOn(browser.bookmarks[name], 'removeListener').mockImplementation(() => {})
    }
    vi.spyOn(browser.permissions, 'contains').mockImplementation(async () => granted as never)
    const request = vi.spyOn(browser.permissions, 'request').mockImplementation(async () => {
      granted = true
      events.fire('onAdded')
      return true as never
    })
    const remove = vi
      .spyOn(browser.permissions, 'remove')
      .mockRejectedValueOnce(new Error('remove failed'))
      .mockImplementation(async () => {
        granted = false
        return true
      })
    renderPanel()
    openSection('Permissions')

    const grant = await screen.findByRole('button', { name: 'Grant Bookmarks' })
    fireEvent.click(grant)
    expect(request).toHaveBeenCalledWith({ permissions: ['bookmarks'] })
    expect(await screen.findByRole('button', { name: 'Revoke Bookmarks' })).toBeTruthy()
    expect(screen.queryByText('Access was denied. Press to try again.')).toBeNull()
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 150)))

    fireEvent.click(screen.getByRole('button', { name: 'Revoke Bookmarks' }))
    await act(() => Promise.resolve())
    expect(screen.getByRole('button', { name: 'Revoke Bookmarks' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Revoke Bookmarks' }))
    expect(remove).toHaveBeenCalledWith({ permissions: ['bookmarks'] })
    expect(await screen.findByRole('button', { name: 'Grant Bookmarks' })).toBeTruthy()
  })

  it('shows and updates the browser managed Location state', async () => {
    const currentLocation = device('granted')
    renderPanel()
    openSection('Permissions')

    const row = screen.getByText('Location').closest('li')!
    expect(await within(row).findByText('Granted')).toBeTruthy()
    expect(within(row).getByText("Change this in your browser's site settings.")).toBeTruthy()

    act(() => currentLocation.set('denied'))

    expect(await within(row).findByText('Blocked')).toBeTruthy()
    expect(within(row).queryByRole('button', { name: 'Grant Location' })).toBeNull()
  })

  it('shows the browser-reported Location state after a refused prompt', async () => {
    const currentLocation = device('prompt')
    currentLocation.getCurrentPosition.mockImplementation((_success, error) => {
      currentLocation.status.state = 'denied'
      error?.()
    })
    renderPanel()
    openSection('Permissions')

    const row = screen.getByText('Location').closest('li')!
    fireEvent.click(await within(row).findByRole('button', { name: 'Grant Location' }))

    expect(await within(row).findByText('Blocked')).toBeTruthy()
  })

  it('shows, revokes, and tracks the Firefox Weather place permission', async () => {
    vi.stubEnv('BROWSER', 'firefox')
    let granted = true
    vi.spyOn(browser.permissions, 'contains').mockImplementation(async (details) =>
      JSON.stringify(details).includes('locationInfo') ? granted : false,
    )
    const remove = vi.spyOn(browser.permissions, 'remove').mockImplementation(async (details) => {
      granted = false
      return JSON.stringify(details).includes('locationInfo')
    })
    renderPanel()
    openSection('Permissions')

    const row = screen.getByText('Weather place').closest('li')!
    expect(await within(row).findByText('Granted')).toBeTruthy()
    fireEvent.click(within(row).getByRole('button', { name: 'Revoke Weather place' }))

    expect(remove).toHaveBeenCalledWith({ data_collection: ['locationInfo'] })
    expect(await within(row).findByRole('button', { name: 'Grant Weather place' })).toBeTruthy()
  })

  it('updates Weather place when Firefox consent is removed outside the page', async () => {
    vi.stubEnv('BROWSER', 'firefox')
    const events = permissionEvents()
    let granted = true
    vi.spyOn(browser.permissions, 'contains').mockImplementation(
      async (details) => JSON.stringify(details).includes('locationInfo') && granted,
    )
    renderPanel({ initialSection: 'permissions' })
    const row = screen.getByText('Weather place').closest('li')!
    await within(row).findByRole('button', { name: 'Revoke Weather place' })

    granted = false
    act(() => events.fire('onRemoved'))

    expect(await within(row).findByRole('button', { name: 'Grant Weather place' })).toBeTruthy()
    expect(within(row).getByText('Not granted')).toBeTruthy()
  })

  it('keeps the Firefox permission state after a rejected action and clears refusal on retry', async () => {
    vi.stubEnv('BROWSER', 'firefox')
    const events = permissionEvents()
    let granted = false
    vi.spyOn(browser.permissions, 'contains').mockImplementation(async (details) =>
      JSON.stringify(details).includes('locationInfo') ? granted : false,
    )
    const request = vi
      .spyOn(browser.permissions, 'request')
      .mockRejectedValueOnce(new Error('request failed'))
      .mockImplementationOnce(async () => {
        granted = true
        events.fire('onAdded')
        return true as never
      })
    renderPanel()
    openSection('Permissions')

    const row = screen.getByText('Weather place').closest('li')!
    const button = within(row).getByRole('button', { name: 'Grant Weather place' })
    fireEvent.click(button)
    const refusal = await within(row).findByText(BOOKMARKS_PERMISSION_REFUSAL_TEXT)
    expect(button.getAttribute('aria-describedby')).toBe(refusal.id)

    fireEvent.click(button)
    expect(request).toHaveBeenCalledTimes(2)
    expect(await within(row).findByRole('button', { name: 'Revoke Weather place' })).toBeTruthy()
    expect(within(row).queryByText(BOOKMARKS_PERMISSION_REFUSAL_TEXT)).toBeNull()

    vi.spyOn(browser.permissions, 'remove').mockRejectedValueOnce(new Error('remove failed'))
    fireEvent.click(within(row).getByRole('button', { name: 'Revoke Weather place' }))
    expect(await within(row).findByRole('button', { name: 'Revoke Weather place' })).toBeTruthy()
  })

  describe('Favourites only', () => {
    it('can turn Favourites only on while a photo is held', async () => {
      await fakeBrowser.storage.sync.clear()
      const { onBackgroundChange } = renderPanel({
        overrides: withPhotos({ mode: 'pinned', pinnedId: 'a' }),
      })

      const toggle = (await screen.findByRole('switch', {
        name: 'Favourites only',
      })) as HTMLInputElement
      expect(await screen.findByText('Mark photos with the heart to use this.')).toBeTruthy()
      expect(toggle.disabled).toBe(true)
      await act(async () => {
        await favouritesItem.setValue({ ids: ['a'], v: 1 })
      })
      await waitFor(() => expect(toggle.disabled).toBe(false))
      fireEvent.click(toggle)

      expect(onBackgroundChange).toHaveBeenCalledWith({
        ...DEFAULT_BACKGROUND,
        favouritesOnly: true,
      })
    })

    it('needs an on-site favourite, hides Tags while on, and reports when favourites leave the site', async () => {
      await fakeBrowser.storage.sync.clear()
      const { onBackgroundChange, rerender } = renderPanel()

      const toggle = (await screen.findByRole('switch', {
        name: 'Favourites only',
      })) as HTMLInputElement
      expect(await screen.findByText('Mark photos with the heart to use this.')).toBeTruthy()
      expect(toggle.disabled).toBe(true)
      expect(screen.getByRole('combobox', { name: 'Tags' })).toBeTruthy()

      await act(async () => {
        await fakeBrowser.storage.sync.set({ favourites: { ids: ['a'], v: 1 } })
      })
      await waitFor(() => expect(toggle.disabled).toBe(false))
      fireEvent.click(toggle)
      expect(onBackgroundChange).toHaveBeenCalledWith({
        ...DEFAULT_BACKGROUND,
        favouritesOnly: true,
      })
      rerender(
        <SettingsPanel
          background={{ ...DEFAULT_BACKGROUND, favouritesOnly: true }}
          currentId="a"
          onBackgroundChange={onBackgroundChange}
          onChange={vi.fn()}
          onClose={vi.fn()}
          photos={PHOTOS}
          settings={settings}
        />,
      )
      expect(screen.queryByRole('combobox', { name: 'Tags' })).toBeNull()
      fireEvent.click(screen.getByRole('switch', { name: 'Favourites only' }))
      rerender(
        <SettingsPanel
          currentId="a"
          onBackgroundChange={onBackgroundChange}
          onChange={vi.fn()}
          onClose={vi.fn()}
          photos={PHOTOS}
          settings={settings}
        />,
      )
      expect(screen.getByRole('combobox', { name: 'Tags' })).toBeTruthy()

      rerender(
        <SettingsPanel
          background={{ ...DEFAULT_BACKGROUND, favouritesOnly: true }}
          currentId="a"
          onBackgroundChange={onBackgroundChange}
          onChange={vi.fn()}
          onClose={vi.fn()}
          photos={[PHOTOS[1]!]}
          settings={settings}
        />,
      )
      expect(
        screen.getByText(
          'None of your favourites are on the site right now, so every photo is cycled.',
        ),
      ).toBeTruthy()
      expect(await favouritesItem.getValue()).toEqual({ ids: ['a'], v: 1 })
    })

    it('keeps the missing-favourites note off for the bundled fallback photo', async () => {
      await fakeBrowser.storage.sync.clear()
      await fakeBrowser.storage.sync.set({ favourites: { ids: [], v: 1 } })
      const photos = [{ ...PHOTOS[0]!, id: 'fallback' }]
      const { container } = renderPanel({
        background: { ...DEFAULT_BACKGROUND, favouritesOnly: true },
        photos,
      })

      const panel = within(container as HTMLElement)
      const toggle = (await panel.findByRole('switch', {
        name: 'Favourites only',
      })) as HTMLInputElement
      await waitFor(() => expect(toggle.disabled).toBe(false))
      expect(
        within(panel.getByRole('dialog', { name: 'Settings' }) as HTMLElement).queryByText(
          /None of your favourites are on the site/,
        ),
      ).toBeNull()
    })

    it('explains that matching Tags remain in use when favourites are gone', async () => {
      await fakeBrowser.storage.sync.clear()
      await fakeBrowser.storage.sync.set({ favourites: { ids: ['gone'], v: 1 } })
      renderPanel({
        background: { ...DEFAULT_BACKGROUND, favouritesOnly: true },
        overrides: withPhotos({ tags: ['water'] }),
      })

      expect(
        await screen.findByText(
          'None of your favourites are on the site right now, so photos matching your selected Tags are cycled.',
        ),
      ).toBeTruthy()
    })
  })

  it('opens as a labelled popover with the close button focused', () => {
    renderPanel()

    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close settings' }))
  })

  it('closes with the button, with Escape and with a click outside', () => {
    const { onClose } = renderPanel()

    fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.pointerDown(document.body)

    expect(onClose).toHaveBeenCalledTimes(3)
  })

  it('stays open for clicks inside it and non-primary clicks outside it', () => {
    const { onClose } = renderPanel()

    fireEvent.pointerDown(screen.getByRole('tab', { name: 'General' }))
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Tide pools' }))
    fireEvent.pointerDown(document.body, { button: 2 })
    fireEvent.pointerDown(document.body, { button: 1 })

    expect(onClose).not.toHaveBeenCalled()
  })

  describe('sections', () => {
    it('lists photos and general settings, starting on photos', () => {
      renderPanel()

      const tabs = screen.getAllByRole('tab')
      expect(tabs.map((tab) => tab.textContent)).toEqual([
        'Background',
        'Widgets',
        'General',
        'Permissions',
      ])
      expect(screen.getByRole('tab', { selected: true }).textContent).toBe('Background')
      expect(screen.getByRole('tabpanel', { name: 'Background' })).toBeTruthy()
    })

    it('switches section from the sidebar', () => {
      renderPanel()

      openSection('General')

      expect(screen.getByRole('tabpanel', { name: 'General' })).toBeTruthy()
      expect(screen.getByRole('combobox', { name: 'Font' })).toBeTruthy()
      expect(screen.queryByLabelText('Change photo')).toBeNull()
    })

    it('moves between sections with the arrow keys', () => {
      renderPanel()
      const photos = screen.getByRole('tab', { name: 'Background' })

      fireEvent.keyDown(photos, { key: 'ArrowDown' })
      expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Widgets' }))
      expect(screen.getByRole('tab', { selected: true }).textContent).toBe('Widgets')

      fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Home' })
      expect(screen.getByRole('tab', { selected: true }).textContent).toBe('Background')

      fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'End' })
      expect(screen.getByRole('tab', { selected: true }).textContent).toBe('Permissions')

      fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowDown' })
      expect(screen.getByRole('tab', { selected: true }).textContent).toBe('Background')
    })

    it('prompts the user to mark a photo when none are favourites', async () => {
      renderPanel()

      expect(screen.queryByRole('tab', { name: 'Favourites' })).toBeNull()
      expect(await screen.findByText('Mark photos with the heart to use this.')).toBeTruthy()
    })
  })

  describe('photos', () => {
    /** Open a dropdown by its label and pick an option. */
    const choose = (field: string, option: string) => {
      fireEvent.click(screen.getByRole('combobox', { name: field }))
      fireEvent.click(screen.getByRole('option', { name: option }))
    }

    it('changes how often the photo changes', () => {
      const { onChange } = renderPanel()

      expect(screen.getByRole('combobox', { name: 'Change photo' }).textContent).toBe('Every hour')
      choose('Change photo', 'Every day')

      expect(onChange).toHaveBeenCalledWith(withPhotos({ frequency: 'daily' }))
      // A choice closes the menu.
      expect(screen.queryByRole('listbox')).toBeNull()
    })

    it('closes only the menu with Escape, not the settings', () => {
      const { onClose } = renderPanel()

      fireEvent.click(screen.getByRole('combobox', { name: 'Change photo' }))
      fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' })

      expect(screen.queryByRole('listbox')).toBeNull()
      expect(onClose).not.toHaveBeenCalled()
    })

    it('keeps the photo on screen when set to never, remembering the frequency', () => {
      const { onChange } = renderPanel()

      choose('Change photo', 'Never')

      expect(onChange).toHaveBeenCalledWith(withPhotos({ mode: 'pinned', pinnedId: 'a' }))
    })

    it('cycles tags chosen from the multi-select', () => {
      const { onChange } = renderPanel()
      const field = screen.getByRole('combobox', { name: 'Tags' })

      expect(field.textContent).toBe('All')
      fireEvent.click(field)
      const menu = within(screen.getByRole('dialog', { name: 'Tags' }))
      expect(menu.getAllByRole('option').map((option) => option.textContent)).toEqual([
        'Beach',
        'Water',
      ])
      fireEvent.click(menu.getByRole('option', { name: 'Water' }))

      expect(onChange).toHaveBeenCalledWith(withPhotos({ tags: ['water'] }))
    })

    it('shows the cycled tags as chips, and removes or resets them from the menu', () => {
      const { onChange } = renderPanel({ overrides: withPhotos({ tags: ['water', 'beach'] }) })
      const field = screen.getByRole('combobox', { name: 'Tags' })

      expect(field.textContent).toBe('WaterBeach')
      fireEvent.click(field)
      const menu = within(screen.getByRole('dialog', { name: 'Tags' }))
      // Only the tags not already chosen are offered.
      expect(menu.queryAllByRole('option')).toEqual([])

      fireEvent.click(menu.getByRole('button', { name: 'Remove Water' }))
      expect(onChange).toHaveBeenLastCalledWith(withPhotos({ tags: ['beach'] }))

      fireEvent.click(menu.getByRole('button', { name: 'Reset to all' }))
      expect(onChange).toHaveBeenLastCalledWith(withPhotos({ tags: [] }))
    })

    it('offers the tags only while cycling, and keeps them for when it resumes', () => {
      const { onChange } = renderPanel({
        overrides: withPhotos({ mode: 'pinned', pinnedId: 'b', tags: ['water'] }),
      })

      expect(screen.getByRole('combobox', { name: 'Change photo' }).textContent).toBe('Never')
      expect(screen.queryByRole('combobox', { name: 'Tags' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Resume cycling' }))

      expect(onChange).toHaveBeenCalledWith(
        withPhotos({ mode: 'cycle', pinnedId: 'b', tags: ['water'] }),
      )
    })

    it('keeps the tags when cycling is set to a frequency again', () => {
      const { onChange } = renderPanel({
        overrides: withPhotos({ mode: 'pinned', pinnedId: 'b', tags: ['water'] }),
      })

      choose('Change photo', 'Every day')

      expect(onChange).toHaveBeenCalledWith(
        withPhotos({ frequency: 'daily', mode: 'cycle', pinnedId: 'b', tags: ['water'] }),
      )
    })

    it('filters the gallery to the tag being cycled, when there is one', () => {
      renderPanel({ overrides: withPhotos({ tags: ['beach'] }) })

      const filters = within(screen.getByRole('group', { name: 'Filter photos' }))
      expect(filters.getByRole('button', { name: 'Beach' }).getAttribute('aria-pressed')).toBe(
        'true',
      )
    })

    it('shows a photo picked from the gallery without changing cycling settings', () => {
      const { onChange, onSelectPhoto } = renderPanel()

      fireEvent.click(screen.getByRole('button', { name: 'Tide pools' }))

      expect(onSelectPhoto).toHaveBeenCalledWith('b')
      expect(onChange).not.toHaveBeenCalled()
    })

    it('reads tags no photo has as all photos, and clears them on the next change', () => {
      const { onChange } = renderPanel({ overrides: withPhotos({ tags: ['mountains'] }) })

      expect(screen.getByRole('combobox', { name: 'Tags' }).textContent).toBe('All')
      const filters = within(screen.getByRole('group', { name: 'Filter photos' }))
      expect(filters.getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('true')
      fireEvent.click(screen.getByLabelText('Dim the photo'))

      expect(onChange).toHaveBeenCalledWith({ ...settings, dim: false })
    })

    it('clears tags the photos lack from other sections too, such as with the fallback photo', () => {
      const { onChange } = renderPanel({
        overrides: withPhotos({ tags: ['water'] }),
        photos: [makePhoto('fallback')],
      })
      openSection('General')

      fireEvent.click(screen.getByRole('combobox', { name: 'Font' }))
      fireEvent.click(screen.getByRole('option', { name: 'Instrument Serif' }))

      expect(onChange).toHaveBeenCalledWith({
        ...settings,
        font: 'instrument-serif',
        photos: { ...settings.photos, tags: [] },
      })
    })

    it('keeps the tags while the photos are loading', () => {
      const { onChange } = renderPanel({ overrides: withPhotos({ tags: ['water'] }), photos: [] })

      expect(screen.getByText('Loading photos…')).toBeTruthy()
      fireEvent.click(screen.getByLabelText('Dim the photo'))

      expect(onChange).toHaveBeenCalledWith({ ...withPhotos({ tags: ['water'] }), dim: false })
    })

    it('has no gallery or tags with only one photo', () => {
      renderPanel({ photos: [makePhoto('fallback')] })

      expect(screen.queryByRole('heading', { name: 'Gallery' })).toBeNull()
      expect(screen.queryByRole('combobox', { name: 'Tags' })).toBeNull()
    })

    it('switches the photo wash off', () => {
      const { onChange } = renderPanel()

      fireEvent.click(screen.getByLabelText('Dim the photo'))

      expect(onChange).toHaveBeenCalledWith({ ...settings, dim: false })
    })

    it('is as tall as there is room for whatever is in it, and leaves the wheel to the browser', () => {
      renderPanel()
      expect(rule('.settings')).toMatch(/\sheight:\s*calc\(100vh - 5\.5rem\)/)
      expect(rule('.settings__body')).toMatch(/overflow-y:\s*auto/)

      const wheel = new WheelEvent('wheel', { cancelable: true, deltaY: 450 })
      screen.getByRole('tabpanel').dispatchEvent(wheel)
      expect(wheel.defaultPrevented).toBe(false)
    })

    it('starts each section from its top', () => {
      renderPanel()
      const body = screen.getByRole('tabpanel')
      body.scrollTop = 200
      openSection('General')
      expect(body.scrollTop).toBe(0)
    })
  })

  describe('background', () => {
    const choose = (field: string, option: string) => {
      fireEvent.click(screen.getByRole('combobox', { name: field }))
      fireEvent.click(screen.getByRole('option', { name: option }))
    }

    it('switches between Photo and Colour without changing photo settings', () => {
      const { onBackgroundChange, onChange, unmount } = renderPanel()

      expect(screen.getByRole('combobox', { name: 'Background' }).textContent).toBe('Photo')
      choose('Background', 'Colour')

      expect(onBackgroundChange).toHaveBeenCalledWith({ ...DEFAULT_BACKGROUND, kind: 'colour' })
      expect(onChange).not.toHaveBeenCalled()
      act(() => unmount())
      renderPanel({ background: { ...DEFAULT_BACKGROUND, kind: 'colour' } })
      expect(screen.getByRole('radiogroup', { name: 'Background colour' })).toBeTruthy()
      expect(screen.queryByRole('heading', { name: 'Cycling' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Tide pools' })).toBeNull()
    })

    it('shows today’s photo controls in Photo mode', () => {
      renderPanel({ background: { ...DEFAULT_BACKGROUND, kind: 'photo' } })

      expect(screen.getByRole('heading', { name: 'Cycling' })).toBeTruthy()
      expect(screen.getByRole('combobox', { name: 'Tags' })).toBeTruthy()
      expect(screen.getByLabelText('Dim the photo')).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Tide pools' })).toBeTruthy()
    })

    it('keeps background controls disabled until the stored choice loads', () => {
      const { onBackgroundChange } = renderPanel({ backgroundLoaded: false })

      expect(
        screen
          .getByRole('combobox', { name: 'Background' })
          .closest('fieldset')
          ?.hasAttribute('disabled'),
      ).toBe(true)
      choose('Background', 'Colour')

      expect(onBackgroundChange).not.toHaveBeenCalled()
    })

    it('offers eight named presets and opens the native picker from Custom colour', () => {
      renderPanel({ background: { ...DEFAULT_BACKGROUND, kind: 'colour' } })
      const radios = screen.getAllByRole('radio')
      expect(radios).toHaveLength(9)
      expect(screen.getByRole('radio', { name: 'Colour 1' })).toBeTruthy()
      expect(screen.getByRole('radio', { name: 'Custom colour' })).toBeTruthy()
      const picker = screen.getByLabelText('Choose custom colour')
      const openPicker = vi.spyOn(picker, 'click')

      fireEvent.click(screen.getByRole('radio', { name: 'Custom colour' }))

      expect(openPicker).toHaveBeenCalledOnce()
      openPicker.mockRestore()
    })

    it('previews and saves a selected preset', () => {
      const { onBackgroundChange, onPreviewColour } = renderPanel({
        background: { ...DEFAULT_BACKGROUND, kind: 'colour' },
      })

      fireEvent.click(screen.getByRole('radio', { name: 'Colour 2' }))

      expect(onPreviewColour).toHaveBeenNthCalledWith(1, '#f2e8cf')
      expect(onBackgroundChange).toHaveBeenCalledWith({
        ...DEFAULT_BACKGROUND,
        colour: '#f2e8cf',
        kind: 'colour',
      })
      expect(onPreviewColour).toHaveBeenLastCalledWith(null)
    })

    it('previews a dragged colour, then commits once when the picker changes', () => {
      const { onBackgroundChange, onPreviewColour } = renderPanel({
        background: { ...DEFAULT_BACKGROUND, kind: 'colour' },
      })
      const picker = screen.getByLabelText('Choose custom colour')

      fireEvent.input(picker, { target: { value: '#123456' } })
      expect(onPreviewColour).toHaveBeenCalledWith('#123456')
      expect(onBackgroundChange).not.toHaveBeenCalled()
      fireEvent.change(picker, { target: { value: '#123456' } })
      expect(onBackgroundChange).toHaveBeenCalledTimes(1)
      expect(onBackgroundChange).toHaveBeenCalledWith({
        ...DEFAULT_BACKGROUND,
        colour: '#123456',
        kind: 'colour',
      })
      expect(onPreviewColour).toHaveBeenLastCalledWith(null)
    })

    it('clears an uncommitted page preview when the native colour picker is cancelled', () => {
      const { onBackgroundChange, onPreviewColour } = renderPanel({
        background: { ...DEFAULT_BACKGROUND, kind: 'colour' },
      })
      const picker = screen.getByLabelText('Choose custom colour')

      fireEvent.input(picker, { target: { value: '#123456' } })
      fireEvent(picker, new Event('cancel', { bubbles: true }))

      expect(onBackgroundChange).not.toHaveBeenCalled()
      expect(onPreviewColour).toHaveBeenLastCalledWith(null)
    })

    it('clears the preview when changing background modes', () => {
      const { onBackgroundChange, onPreviewColour } = renderPanel({
        background: { ...DEFAULT_BACKGROUND, kind: 'colour' },
      })
      fireEvent.input(screen.getByLabelText('Choose custom colour'), {
        target: { value: '#123456' },
      })

      choose('Background', 'Photo')

      expect(onBackgroundChange).toHaveBeenCalledWith({ ...DEFAULT_BACKGROUND, kind: 'photo' })
      expect(onPreviewColour).toHaveBeenLastCalledWith(null)
    })

    it('shows the update message and disables background controls when its item is newer', () => {
      renderPanel({ backgroundReadOnly: true })

      expect(screen.getByText('Update Lander to change this.')).toBeTruthy()
      expect(
        screen
          .getByRole('combobox', { name: 'Background' })
          .closest('fieldset')
          ?.hasAttribute('disabled'),
      ).toBe(true)
    })

    it('accepts a valid hex value and explains an invalid one', () => {
      const { onBackgroundChange } = renderPanel({
        background: { ...DEFAULT_BACKGROUND, kind: 'colour' },
      })
      const hex = screen.getByRole('textbox', { name: 'Hex colour' })

      fireEvent.input(hex, { target: { value: '1a2b3c' } })
      fireEvent.keyDown(hex, { key: 'Enter' })
      expect(onBackgroundChange).toHaveBeenLastCalledWith({
        ...DEFAULT_BACKGROUND,
        colour: '#1a2b3c',
        kind: 'colour',
      })
      fireEvent.input(hex, { target: { value: '12345g' } })
      fireEvent.keyDown(hex, { key: 'Enter' })
      expect(screen.getByText('Use six digits, like 1a2b3c')).toBeTruthy()
    })

    it('commits a valid hex value when the field loses focus', () => {
      const { onBackgroundChange } = renderPanel({
        background: { ...DEFAULT_BACKGROUND, kind: 'colour' },
      })
      const hex = screen.getByRole('textbox', { name: 'Hex colour' })

      fireEvent.input(hex, { target: { value: '#a1b2c3' } })
      fireEvent.blur(hex)

      expect(onBackgroundChange).toHaveBeenCalledWith({
        ...DEFAULT_BACKGROUND,
        colour: '#a1b2c3',
        kind: 'colour',
      })
    })
  })

  describe('general', () => {
    it('changes the font', () => {
      const { onChange } = renderPanel()
      openSection('General')

      fireEvent.click(screen.getByRole('combobox', { name: 'Font' }))
      fireEvent.click(screen.getByRole('option', { name: 'Instrument Serif' }))

      expect(onChange).toHaveBeenCalledWith({ ...settings, font: 'instrument-serif' })
    })
  })

  describe('tour', () => {
    const TOUR: SettingsStop[] = [
      { body: 'About the font.', id: 'tour-general', section: 'general', title: 'Font stop' },
      { body: 'About the photos.', id: 'tour-photos', section: 'photos', title: 'Photos stop' },
    ]

    const renderTour = () => {
      const onClose = vi.fn()
      render(
        <SettingsPanel
          currentId="a"
          onChange={vi.fn()}
          onClose={onClose}
          photos={PHOTOS}
          settings={settings}
          tour={TOUR}
        />,
      )
      return { onClose }
    }

    const selectedTab = () => screen.getByRole('tab', { selected: true }).textContent

    it('opens on the section named by initialSection', () => {
      render(
        <SettingsPanel
          currentId="a"
          initialSection="general"
          onChange={vi.fn()}
          onClose={vi.fn()}
          photos={PHOTOS}
          settings={settings}
        />,
      )

      expect(selectedTab()).toBe('General')
      expect(screen.queryByRole('note')).toBeNull()
    })

    it('asks before a primary press outside the panel can close it during a carried tour', async () => {
      const onClose = vi.fn()
      render(
        <SettingsPanel
          currentId="a"
          onChange={vi.fn()}
          onClose={onClose}
          photos={PHOTOS}
          settings={settings}
          tour={TOUR}
          tourProgress={{ before: 2, total: 4 }}
        />,
      )
      const closeButton = screen.getByRole('button', { name: 'Close settings' })
      const nativeFocus = HTMLElement.prototype.focus
      let openDialogWhenFocused: 'never-focused' | Element | null = 'never-focused'
      vi.spyOn(closeButton, 'focus').mockImplementation((options) => {
        openDialogWhenFocused = document.querySelector('dialog[open]')
        nativeFocus.call(closeButton, options)
      })

      const press = new Event('pointerdown', { bubbles: true, cancelable: true }) as PointerEvent
      Object.defineProperty(press, 'button', { value: 0 })
      fireEvent(document.body, press)

      expect(press.defaultPrevented).toBe(true)
      const warning = screen.getByRole('dialog', { name: 'Leave the tour?' })
      expect(screen.getByRole('note').textContent).toContain('Font stop')
      expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy()
      expect(onClose).not.toHaveBeenCalled()

      // A press on the warning dialog itself must not close the Settings panel underneath.
      fireEvent.pointerDown(warning, { button: 0 })
      expect(onClose).not.toHaveBeenCalled()

      fireEvent.pointerUp(document.body, { button: 0 })
      await new Promise((resolve) => setTimeout(resolve, 5))

      fireEvent.click(screen.getByRole('button', { name: COPY['tour-leave.leave'] }))

      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: 'Leave the tour?' })).toBeNull()
        expect(screen.queryByRole('note')).toBeNull()
      })
      expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy()
      expect(openDialogWhenFocused).toBeNull()
      expect(document.activeElement).toBe(closeButton)
    })

    it('restores focus to the tour action button when Keep going is chosen', async () => {
      render(
        <SettingsPanel
          currentId="a"
          onChange={vi.fn()}
          onClose={vi.fn()}
          photos={PHOTOS}
          settings={settings}
          tour={TOUR}
          tourProgress={{ before: 2, total: 4 }}
        />,
      )
      const press = new Event('pointerdown', { bubbles: true, cancelable: true }) as PointerEvent
      Object.defineProperty(press, 'button', { value: 0 })
      fireEvent(document.body, press)
      fireEvent.pointerUp(document.body, { button: 0 })
      await new Promise((resolve) => setTimeout(resolve, 5))

      fireEvent.click(screen.getByRole('button', { name: COPY['tour-leave.stay'] }))

      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: 'Leave the tour?' })).toBeNull()
        expect(document.activeElement).toBe(
          within(screen.getByRole('note')).getByRole('button', { name: COPY['tour.next'] }),
        )
      })
    })

    it('leaves a press inside the panel alone during a carried tour', () => {
      const onClose = vi.fn()
      render(
        <SettingsPanel
          currentId="a"
          onChange={vi.fn()}
          onClose={onClose}
          photos={PHOTOS}
          settings={settings}
          tour={TOUR}
          tourProgress={{ before: 2, total: 4 }}
        />,
      )
      const press = new Event('pointerdown', { bubbles: true, cancelable: true }) as PointerEvent
      Object.defineProperty(press, 'button', { value: 0 })
      fireEvent(screen.getByRole('tab', { name: 'Background' }), press)

      expect(press.defaultPrevented).toBe(false)
      expect(screen.queryByRole('dialog', { name: 'Leave the tour?' })).toBeNull()
      expect(onClose).not.toHaveBeenCalled()
    })

    it('lets an outside press close a standalone panel tour without the warning', () => {
      const { onClose } = renderTour()

      const press = new Event('pointerdown', { bubbles: true, cancelable: true }) as PointerEvent
      Object.defineProperty(press, 'button', { value: 0 })
      fireEvent(document.body, press)

      expect(press.defaultPrevented).toBe(false)
      expect(screen.queryByRole('dialog', { name: 'Leave the tour?' })).toBeNull()
      expect(onClose).toHaveBeenCalledOnce()
    })

    it('starts on the first stop and its section', () => {
      renderTour()

      expect(selectedTab()).toBe('General')
      const note = screen.getByRole('note')
      expect(within(note).getByText('Font stop')).toBeTruthy()
      expect(within(note).getByText('About the font.')).toBeTruthy()
      expect(within(note).getByText('1 of 2')).toBeTruthy()
    })

    it('moves to the next stop and its section, and ends after the last', async () => {
      renderTour()

      fireEvent.click(screen.getByRole('button', { name: COPY['tour.next'] }))

      // The note fades out first, and comes back as the next stop.
      expect(screen.getByRole('note').classList.contains('callout--leaving')).toBe(true)
      await waitFor(() => expect(selectedTab()).toBe('Background'))
      expect(within(screen.getByRole('note')).getByText('2 of 2')).toBeTruthy()
      expect(screen.getByRole('note').classList.contains('callout--leaving')).toBe(false)

      fireEvent.click(screen.getByRole('button', { name: COPY['tour.done'] }))

      await waitFor(() => expect(screen.queryByRole('note')).toBeNull())
      expect(selectedTab()).toBe('Background')
    })

    it('follows a section opened by hand, and stays put on one it has no stop for', () => {
      renderTour()

      openSection('Background')
      expect(within(screen.getByRole('note')).getByText('Photos stop')).toBeTruthy()

      openSection('General')
      expect(within(screen.getByRole('note')).getByText('Font stop')).toBeTruthy()
    })

    it('counts the stops with the ones on the page when it carries on from them', () => {
      render(
        <SettingsPanel
          currentId="a"
          onChange={vi.fn()}
          onClose={vi.fn()}
          photos={PHOTOS}
          settings={settings}
          tour={TOUR}
          tourProgress={{ before: 5, total: 7 }}
        />,
      )

      expect(within(screen.getByRole('note')).getByText('6 of 7')).toBeTruthy()
    })

    it('has focus on the Close button when it is opened alone, and on its Next button when it carries on from the page', () => {
      const { unmount } = render(
        <SettingsPanel
          currentId="a"
          onChange={vi.fn()}
          onClose={vi.fn()}
          photos={PHOTOS}
          settings={settings}
          tour={TOUR}
        />,
      )
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close settings' }))
      act(() => unmount())

      render(
        <SettingsPanel
          currentId="a"
          onChange={vi.fn()}
          onClose={vi.fn()}
          photos={PHOTOS}
          settings={settings}
          tour={TOUR}
          tourProgress={{ before: 5, total: 7 }}
        />,
      )
      // Where the page's Next button had it: the next press goes on with the tour.
      expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY['tour.next'] }))
    })

    it('puts focus on the Close button when the last stop is done, or the note dismissed', async () => {
      renderTour()
      fireEvent.click(screen.getByRole('button', { name: COPY['tour.next'] }))
      await waitFor(() => expect(selectedTab()).toBe('Background'))
      const done = screen.getByRole('button', { name: COPY['tour.done'] })
      done.focus()

      fireEvent.click(done)

      await waitFor(() => expect(screen.queryByRole('note')).toBeNull())
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close settings' }))
    })

    it('leaves focus alone when the tour ends with it on something else', async () => {
      renderTour()
      const tab = screen.getByRole('tab', { name: 'Background' })
      tab.focus()

      fireEvent.click(screen.getByRole('button', { name: COPY['callout.dismiss'] }))

      await waitFor(() => expect(screen.queryByRole('note')).toBeNull())
      expect(document.activeElement).toBe(tab)
    })

    it('ends when dismissed, without closing the settings', async () => {
      const { onClose } = renderTour()

      // A press on the note is inside the panel, not a click outside it.
      fireEvent.pointerDown(screen.getByRole('note'))
      fireEvent.click(screen.getByRole('button', { name: COPY['callout.dismiss'] }))

      await waitFor(() => expect(screen.queryByRole('note')).toBeNull())
      expect(onClose).not.toHaveBeenCalled()

      // And it doesn't come back with the next section.
      openSection('General')
      expect(screen.queryByRole('note')).toBeNull()
    })
  })
})

describe('SettingsPanel, when the settings are from a newer version', () => {
  const LINE = 'Update Lander to change this.'

  const renderReadOnly = (readOnly: boolean, shown: Settings = settings) => {
    const onChange = vi.fn()
    render(
      <SettingsPanel
        currentId="a"
        onChange={onChange}
        onClose={() => {}}
        photos={PHOTOS}
        readOnly={readOnly}
        settings={shown}
      />,
    )
    return { onChange }
  }

  /**
   * Every control in the open section, which the browser turns off with the fieldset around them
   * (the test DOM does not, so this looks for the fieldset).
   */
  const controlsInDisabledFieldset = () => {
    const section = screen.getByRole('tabpanel')
    const fieldset = section.querySelector('fieldset[disabled]')
    // The Edit button in General is not one of them: it changes no setting (see below).
    const controls = [...section.querySelectorAll('button, input, select')].filter(
      (control) => control.textContent !== 'Edit',
    )
    return { all: controls, inside: controls.filter((control) => fieldset?.contains(control)) }
  }

  it('says to update, at the top, and puts every control in the section in a disabled fieldset', () => {
    renderReadOnly(true)

    expect(screen.getByText(LINE)).toBeTruthy()
    const { all, inside } = controlsInDisabledFieldset()
    expect(all.length).toBeGreaterThan(0)
    expect(inside).toEqual(all)
  })

  it('describes the disabled fieldset with the line, so a screen reader hears why', () => {
    renderReadOnly(true)

    const fieldset = screen.getByRole('tabpanel').querySelector('fieldset[disabled]')
    const describedBy = fieldset?.getAttribute('aria-describedby')
    expect(describedBy).toBeTruthy()
    expect(document.getElementById(describedBy ?? '')?.textContent).toBe(LINE)
  })

  it('has no description on the fieldset when the settings can be changed', () => {
    renderReadOnly(false)

    expect(
      screen.getByRole('tabpanel').querySelector('fieldset')?.hasAttribute('aria-describedby'),
    ).toBe(false)
  })

  it('does so in every section, and keeps the tabs enabled to look around', () => {
    renderReadOnly(true)

    for (const name of ['General', 'Background']) {
      openSection(name)
      const { all, inside } = controlsInDisabledFieldset()
      expect(all.length).toBeGreaterThan(0)
      expect(inside).toEqual(all)
    }
    expect(screen.getByRole('tab', { name: 'General' }).closest('fieldset')).toBeNull()
  })

  it('is as it was, with no line, when the settings can be changed', () => {
    renderReadOnly(false)

    expect(screen.queryByText(LINE)).toBeNull()
    expect(screen.getByRole('tabpanel').querySelector('fieldset[disabled]')).toBeNull()
  })
})

describe('SettingsPanel, before the stored settings have arrived', () => {
  const renderLoading = () => {
    const onChange = vi.fn()
    render(
      <SettingsPanel
        currentId="a"
        onChange={onChange}
        onClose={() => {}}
        photos={PHOTOS}
        settings={settings}
        settingsLoaded={false}
      />,
    )
    return { onChange }
  }

  it.each(['Background', 'General'])(
    'puts every control in %s in a disabled fieldset, without saying to update Lander',
    (name) => {
      renderLoading()
      openSection(name)

      const section = screen.getByRole('tabpanel')
      const fieldset = section.querySelector('fieldset[disabled]')
      const controls = [...section.querySelectorAll('button, input, select')]
      expect(controls.length).toBeGreaterThan(0)
      expect(controls.filter((control) => !fieldset?.contains(control))).toEqual([])
      expect(fieldset?.hasAttribute('aria-describedby')).toBe(false)
      expect(screen.queryByText(/Update Lander/)).toBeNull()
    },
  )

  const choose = (field: string, option: string) => {
    fireEvent.click(screen.getByRole('combobox', { name: field }))
    fireEvent.click(screen.getByRole('option', { name: option }))
  }

  // The test DOM lets a press through a disabled fieldset, so these also cover one that gets there.
  it('saves nothing from the font, Tags, Change photo or Dim', () => {
    const { onChange } = renderLoading()

    choose('Tags', 'Water')
    choose('Change photo', 'Every day')
    fireEvent.click(screen.getByLabelText('Dim the photo'))
    openSection('General')
    choose('Font', 'Geist')

    expect(onChange).not.toHaveBeenCalled()
  })

  it('disables Size, without saying to update Lander', () => {
    renderLoading()
    openSection('Widgets')

    const size = screen.getByRole('combobox', { name: 'Size' }) as HTMLButtonElement
    expect(size.disabled).toBe(true)
    expect(screen.queryByText(/Update Lander/)).toBeNull()
  })
})
