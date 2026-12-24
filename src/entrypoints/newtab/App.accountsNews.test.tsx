import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { COPY } from '@/onboarding/copy'
import { onboardingItem } from '@/onboarding/storage'
import { PAGE_SEEDS, seedPage } from '@/test/seed'

import { App } from './App'

// The note about accounts, with the news as it ships. That it stays away during the question of a
// first sign-in is in App.account.test.tsx, and from a new install in App.layoutNews.test.tsx.

/** The test DOM has no layout: everything is drawn where the Settings button is. */
const draw = () => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(1376, 834, 40, 40),
  )
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(256)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(140)
}

/** Long enough for a note that is coming to have come. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)))
const gear = () => screen.getByRole('button', { name: 'Settings' })
const dismissed = async () => (await onboardingItem.getValue())?.dismissed
const pressIn = (note: HTMLElement, name: string) =>
  fireEvent.click(within(note).getByRole('button', { name }))

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
  vi.stubGlobal('innerWidth', 1440)
  vi.stubGlobal('innerHeight', 900)
  draw()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute('style')
})

describe('App, with the update note about accounts', () => {
  it('shows it above the Settings button, taking no focus and asking nobody', async () => {
    await seedPage(PAGE_SEEDS.accountsNews)
    render(<App />)

    const note = await screen.findByRole('note')
    expect(within(note).getByText(COPY['news-accounts.title'])).toBeTruthy()
    expect(within(note).getByText(COPY['news-accounts.body'])).toBeTruthy()
    expect(gear().dataset.calloutTarget).toBe('settings')
    expect(note.dataset.side).toBe('above')
    expect(note.contains(document.activeElement)).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('opens Settings at Account with its button, and is not shown again', async () => {
    await seedPage(PAGE_SEEDS.accountsNews)
    const set = vi.spyOn(fakeBrowser.storage.sync, 'set')
    const { unmount } = render(<App />)

    pressIn(await screen.findByRole('note'), COPY['news.show-me'])

    const settings = await screen.findByRole('dialog', { name: 'Settings' })
    expect(within(settings).getByRole('tab', { name: 'Account', selected: true })).toBeTruthy()
    expect(screen.queryByRole('note')).toBeNull()
    await waitFor(async () =>
      expect(await dismissed()).toEqual(['layout', 'accounts', 'sign-in-invite']),
    )
    await settle()
    expect(new Set(set.mock.calls.flatMap(([items]) => Object.keys(items)))).toEqual(
      new Set(['onboarding']),
    )

    act(() => unmount())
    render(<App />)
    await settle()
    expect(screen.queryByRole('note')).toBeNull()
  })

  it('leaves focus in the settings, and then on the Settings button', async () => {
    await seedPage(PAGE_SEEDS.accountsNews)
    render(<App />)
    pressIn(await screen.findByRole('note'), COPY['news.show-me'])

    const settings = await screen.findByRole('dialog', { name: 'Settings' })
    await waitFor(() => expect(settings.contains(document.activeElement)).toBe(true))
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(gear())
  })

  it('is dismissed with its Dismiss button, which leaves focus on the Settings button', async () => {
    await seedPage(PAGE_SEEDS.accountsNews)
    render(<App />)

    pressIn(await screen.findByRole('note'), COPY['callout.dismiss'])

    await waitFor(() => expect(screen.queryByRole('note')).toBeNull())
    expect(document.activeElement).toBe(gear())
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(async () =>
      expect(await dismissed()).toEqual(['layout', 'accounts', 'sign-in-invite']),
    )
  })

  it('comes on a later page than the note about the Layout, for an update from v0.2.3', async () => {
    await seedPage(PAGE_SEEDS.layoutNewsClockOnly)
    const { unmount } = render(<App />)

    const note = await screen.findByRole('note')
    expect(within(note).getByText(COPY['news-layout.title'])).toBeTruthy()
    pressIn(note, COPY['callout.dismiss'])
    await waitFor(async () => expect(await dismissed()).toEqual(['layout']))
    await settle()
    expect(screen.queryByRole('note')).toBeNull()

    act(() => unmount())
    render(<App />)
    expect(await screen.findByText(COPY['news-accounts.title'])).toBeTruthy()
  })

  it('is dismissed with the invite for someone signed in', async () => {
    await seedPage({ ...PAGE_SEEDS.accountsNews, account: 'person@example.com' })
    const { container } = render(<App />)

    await waitFor(() => expect(container.querySelector('.slots')).not.toBeNull())
    await settle()
    expect(screen.queryByRole('note')).toBeNull()
    expect(await dismissed()).toEqual(['layout', 'accounts', 'sign-in-invite'])
  })

  it('waits for the welcome, and for the tour after it', async () => {
    await seedPage({ onboarding: { dismissed: ['layout'], welcomed: false } })
    render(<App />)

    const tour = await screen.findByRole('button', { name: COPY['welcome.tour'] })
    await settle()
    expect(screen.queryByRole('note')).toBeNull()

    fireEvent.click(tour)
    expect(await screen.findByText(COPY['tour-edit.title'])).toBeTruthy()
    await settle()
    expect(screen.getAllByRole('note')).toHaveLength(1)
    expect(screen.queryByText(COPY['news-accounts.title'])).toBeNull()
  })
})
