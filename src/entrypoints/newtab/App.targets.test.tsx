import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import type { Slot } from '@/layout/slots'
import { checkLayout } from '@/layout/slots'
import { layoutItem } from '@/layout/storage'
import type { CalloutInfo } from '@/onboarding/callouts'
import { COPY } from '@/onboarding/copy'
import { onboardingItem } from '@/onboarding/storage'
import { makePlace } from '@/test/fixtures'
import { PAGE_SEEDS, seedPage } from '@/test/seed'

import { App } from './App'

// The news the page is told about. `callouts.ts` has none that point at the page yet (a later
// change adds them), so the tests bring their own, as the page would get them.
const news = vi.hoisted(() => ({ current: [] as CalloutInfo[] }))
vi.mock('@/onboarding/callouts', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/onboarding/callouts')>()
  return {
    ...original,
    get NEWS() {
      return news.current
    },
  }
})

const AT_EDIT: CalloutInfo = {
  body: 'Edit the page here.',
  id: 'at-edit',
  target: 'edit',
  title: 'Edit mode',
}

/**
 * The test DOM has no layout: every element is drawn where the Bottom bar's Edit button is, which
 * is enough for a callout to find its target and sit above it.
 */
const draw = () => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(1100, 834, 40, 40),
  )
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(256)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(140)
}

beforeEach(async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
  vi.stubGlobal('innerWidth', 1440)
  vi.stubGlobal('innerHeight', 900)
  // A page that has been seen before: no welcome, and the Clock and the Weather on the page.
  await seedPage({
    ...PAGE_SEEDS.slotsUpdatedClockAndWeather,
    onboarding: { dismissed: [], welcomed: true },
  })
  draw()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  news.current = []
  document.documentElement.removeAttribute('style')
})

describe('App, with news that points at the page', () => {
  it('puts the news beside the Edit button, once the page has drawn it', async () => {
    news.current = [AT_EDIT]
    render(<App />)

    const note = await screen.findByRole('note')
    expect(note.textContent).toContain('Edit mode')
    expect(note.classList.contains('callout--beside')).toBe(true)
    expect(note.dataset.side).toBe('above')
    // Above the button, clear of it: the button is at 834 and the note 140 tall, 12 away.
    expect(note.style.top).toBe(`${834 - 12 - 140}px`)
  })

  it('is before the Widgets and the Bottom bar in the Tab order, and takes no focus', async () => {
    news.current = [AT_EDIT]
    const { container } = render(<App />)

    const note = await screen.findByRole('note')
    const grid = await waitFor(() => {
      const found = container.querySelector('.slots')
      if (!found) throw new Error('nothing drawn yet')
      return found
    })
    const edit = screen.getByRole('button', { name: 'Edit' })
    expect(note.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(note.compareDocumentPosition(edit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(note.contains(document.activeElement)).toBe(false)
  })

  it('is dismissed with its button, and kept dismissed', async () => {
    news.current = [AT_EDIT]
    const { unmount } = render(<App />)

    fireEvent.click(
      within(await screen.findByRole('note')).getByRole('button', { name: COPY['news.got-it'] }),
    )

    await waitFor(() => expect(screen.queryByRole('note')).toBeNull())
    await waitFor(async () =>
      expect((await onboardingItem.getValue())?.dismissed).toEqual(['at-edit']),
    )

    act(() => unmount())
    render(<App />)
    await screen.findByRole('button', { name: 'Edit' })
    expect(screen.queryByRole('note')).toBeNull()
  })

  it('draws one note a page load: the next comes on a later one', async () => {
    news.current = [AT_EDIT, { ...AT_EDIT, id: 'at-edit-too', title: 'Edit mode, again' }]
    const { unmount } = render(<App />)
    const first = await screen.findByRole('note')
    expect(first.textContent).toContain('Edit mode')

    fireEvent.click(within(first).getByRole('button', { name: COPY['news.got-it'] }))

    await waitFor(async () =>
      expect((await onboardingItem.getValue())?.dismissed).toEqual(['at-edit']),
    )
    // Long enough for the availability check to have answered.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByRole('note')).toBeNull()

    act(() => unmount())
    render(<App />)
    expect(await screen.findByText('Edit mode, again')).toBeTruthy()
  })

  it('is dismissed with the Dismiss as well, and only adds its id', async () => {
    news.current = [AT_EDIT]
    await onboardingItem.setValue({ dismissed: ['seen-before'], welcomed: true })
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: COPY['callout.dismiss'] }))

    await waitFor(async () =>
      expect(await onboardingItem.getValue()).toEqual({
        dismissed: ['seen-before', 'at-edit'],
        welcomed: true,
      }),
    )
  })

  it('is not drawn when its target is not on the page, and is not used up', async () => {
    news.current = [{ ...AT_EDIT, id: 'at-date', target: 'widget:date' }]
    const { container } = render(<App />)

    await waitFor(() => expect(container.querySelector('.widget-box')).not.toBeNull())
    // Long enough for the availability check to have answered.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.queryByRole('note')).toBeNull()
    expect((await onboardingItem.getValue())?.dismissed).toEqual([])
  })

  it('points at a Widget, found by its type', async () => {
    news.current = [{ ...AT_EDIT, id: 'at-weather', target: 'widget:weather' }]
    render(<App />)

    const note = await screen.findByRole('note')
    expect(note.dataset.side).toBe('right')
  })

  it('waits for what only edit mode draws, and goes when edit mode does', async () => {
    news.current = [{ ...AT_EDIT, id: 'at-options', target: 'options' }]
    const { container } = render(<App />)
    await waitFor(() => expect(container.querySelector('.widget-box')).not.toBeNull())
    expect(screen.queryByRole('note')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    await screen.findByRole('note')

    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('note')).toBeNull())
    expect((await onboardingItem.getValue())?.dismissed).toEqual([])
  })

  it('is out of the way while settings are open, as news is', async () => {
    news.current = [AT_EDIT]
    render(<App />)
    await screen.findByRole('note')

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))

    await screen.findByRole('dialog', { name: 'Settings' })
    expect(screen.queryByRole('note')).toBeNull()
  })

  it.each([COPY['callout.dismiss'], COPY['news.got-it']])(
    'writes only the id it was dismissed by, with %s: nothing else of the synced settings',
    async (button) => {
      news.current = [AT_EDIT]
      const set = vi.spyOn(fakeBrowser.storage.sync, 'set')
      render(<App />)

      fireEvent.click(await screen.findByRole('button', { name: button }))
      // Settled first: the dismissal has landed, and long enough has gone by for any other save
      // (the settings' queue is a few milliseconds) to have been written too.
      await vi.waitFor(async () =>
        expect((await onboardingItem.getValue())?.dismissed).toEqual(['at-edit']),
      )
      await new Promise((resolve) => setTimeout(resolve, 50))

      const keys = set.mock.calls.flatMap(([items]) => Object.keys(items))
      expect(new Set(keys)).toEqual(new Set(['onboarding']))
    },
  )

  it('follows a Widget the Layout moves, with nothing but its place changing', async () => {
    const weatherIn = (slot: Slot) => ({
      v: 2,
      widgets: [
        {
          id: 'weather1',
          options: { place: makePlace(), unit: 'celsius' },
          slot,
          type: 'weather',
        },
      ],
    })
    news.current = [{ ...AT_EDIT, id: 'at-weather', target: 'widget:weather' }]
    await seedPage({
      ...PAGE_SEEDS.slotsUpdatedClockAndWeather,
      layout: weatherIn('top-right'),
      onboarding: { dismissed: [], welcomed: true },
    })
    // The test DOM lays nothing out: the box is said to be on the side its Slot is on.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (!this.classList.contains('widget-box')) return new DOMRect(1100, 834, 40, 40)
      return new DOMRect(this.dataset.slot === 'top-right' ? 1100 : 300, 100, 200, 100)
    })
    // With the page's own word that something was added or taken away out of the way, so that
    // the Layout alone is what moves the callout: a Widget's place is a style, not an element.
    vi.stubGlobal(
      'MutationObserver',
      class {
        disconnect() {}
        observe() {}
        takeRecords() {
          return []
        }
      },
    )
    render(<App />)
    const note = await screen.findByRole('note')
    // No room on its right: to its left.
    expect(note.dataset.side).toBe('left')
    const before = note.style.left

    await layoutItem.setValue(checkLayout(weatherIn('top-left')))

    await waitFor(() => expect(note.dataset.side).toBe('right'))
    expect(note.style.left).not.toBe(before)
    expect(note.style.left).toBe(`${300 + 200 + 12}px`)
  })

  it('has the news about the settings before the Widgets too, where a keyboard comes to it first', async () => {
    news.current = [{ body: 'See it here.', id: 'at-settings', section: 'general', title: 'New' }]
    const { container } = render(<App />)

    const note = await screen.findByRole('note')
    const grid = await waitFor(() => {
      const found = container.querySelector('.slots')
      if (!found) throw new Error('nothing drawn yet')
      return found
    })
    expect(note.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('opens the settings at the section named, from the news about the settings, and dismisses it', async () => {
    news.current = [{ body: 'See it here.', id: 'at-settings', section: 'general', title: 'New' }]
    render(<App />)

    fireEvent.click(within(await screen.findByRole('note')).getByRole('button', { name: 'Set up' }))

    await screen.findByRole('dialog', { name: 'Settings' })
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('General')
    expect(screen.queryByRole('note')).toBeNull()
    await waitFor(async () =>
      expect((await onboardingItem.getValue())?.dismissed).toEqual(['at-settings']),
    )
  })
})
