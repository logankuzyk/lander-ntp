import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { account } from '@/account/account'
import { BACKGROUND_HINT_KEY } from '@/backdrop/paintHint'
import { exampleLayout } from '@/layout/fixtures'
import { COPY } from '@/onboarding/copy'
import { DEFAULT_SETTINGS } from '@/settings/schema'
import { content } from '@/sync/shapes'
import { SYNC_LAYOUT } from '@/sync/shapes/fixtures'
import { fakeAccountServer } from '@/test/accountServer'
import { STORY_PHOTOS } from '@/test/fixtures'
import { PAGE_SEEDS, seedPage } from '@/test/seed'

import { App } from './App'

// The page with an account: the sync it starts, and the question it draws.

let server: ReturnType<typeof fakeAccountServer>

const question = () => screen.queryByRole('region', { name: 'Choose which page to keep' })
const findQuestion = () => screen.findByRole('region', { name: 'Choose which page to keep' })
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const layout = async () => (await fakeBrowser.storage.sync.get('layout')).layout
const signIn = () =>
  fakeBrowser.storage.local.set({ account: { email: 'person@example.com', token: 'token' } })

beforeEach(async () => {
  server = fakeAccountServer()
  vi.stubGlobal('fetch', vi.fn(server.fetch))
  await account.initialize()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.documentElement.removeAttribute('style')
})

describe('App, with nobody signed in', () => {
  it('asks the account server for nothing and stores nothing of the sync', async () => {
    await seedPage(PAGE_SEEDS.settledInstall)
    const before = await fakeBrowser.storage.sync.get(null)
    const { container } = render(<App />)
    await waitFor(() => expect(container.querySelector('time')).not.toBeNull())
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    window.dispatchEvent(new Event('online'))
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))

    expect(fetch).not.toHaveBeenCalled()
    expect(await fakeBrowser.storage.sync.get(null)).toEqual(before)
    const local = Object.keys(await fakeBrowser.storage.local.get(null))
    expect(local.filter((key) => /account|sync/.test(key))).toEqual([])
  })
})

describe('App, signed in', () => {
  it('draws a change from the account, and sends the page’s own, once', async () => {
    await seedPage(PAGE_SEEDS.settledInstall)
    server.put('layout', exampleLayout())
    server.put('settings', { ...DEFAULT_SETTINGS, font: 'geist' })
    await signIn()
    render(<App />)
    await waitFor(async () =>
      expect((await fakeBrowser.storage.sync.get('settings')).settings).toMatchObject({
        font: 'geist',
      }),
    )
    expect(question()).toBeNull()

    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Clock' }))
    await waitFor(() => expect(server.of('PUT', '/v1/sync/layout')).toHaveLength(1))
    expect(server.items.layout?.value).toEqual(await layout())
  })

  /** Holds the account's answer back until the page is drawn as this browser has it. */
  const holdAnswer = () => {
    let release = () => {}
    const held = new Promise<undefined>((resolve) => {
      release = () => resolve(undefined)
    })
    server.answer = () => held
    return () => {
      server.answer = undefined
      release()
    }
  }

  it('draws a background from the account in place of the old one, for the next tab too', async () => {
    const colour = (value: string) => ({
      colour: value,
      favouritesOnly: false,
      kind: 'colour',
      v: 1,
    })
    await seedPage(PAGE_SEEDS.settledInstall)
    await fakeBrowser.storage.sync.set({ background: colour('#1d3557') })
    server.put('background', colour('#1d3557'))
    server.put('background', colour('#f2e8cf'))
    await fakeBrowser.storage.local.set({
      sync: {
        email: 'person@example.com',
        known: { background: content(colour('#1d3557')) },
        refused: {},
        v: 1,
      },
      'sync-choice': { email: 'person@example.com', state: 'complete', v: 1 },
    })
    await signIn()
    const release = holdAnswer()
    const { container } = render(<App />)
    const drawn = () => container.querySelector('.background')?.getAttribute('style')
    await waitFor(() => expect(drawn()).toContain('#1d3557'))
    const seen: unknown[] = []
    const watching = new MutationObserver(() => void seen.push(drawn()))
    watching.observe(container, { attributes: true, childList: true, subtree: true })

    release()
    await waitFor(() => expect(drawn()).toContain('#f2e8cf'))
    expect(container.querySelector('.app')?.getAttribute('data-ink')).toBe('dark')
    await waitFor(() => expect(localStorage.getItem(BACKGROUND_HINT_KEY)).toContain('#f2e8cf'))
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    watching.disconnect()
    // Once it is there the old one does not come back.
    const first = seen.findIndex((style) => String(style).includes('#f2e8cf'))
    expect(seen.slice(first).every((style) => String(style).includes('#f2e8cf'))).toBe(true)
    expect(server.of('PUT', '/v1/sync/background')).toEqual([])
  })

  it('draws a favourite from the account on the photo that is open', async () => {
    await seedPage(PAGE_SEEDS.settledInstall)
    server.put('favourites', { ids: STORY_PHOTOS.map(({ id }) => id), v: 1 })
    await signIn()
    const release = holdAnswer()
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Photo details' }))
    const heart = await screen.findByRole('button', { name: /favourite/i })
    expect(heart.getAttribute('aria-pressed')).toBe('false')

    release()
    await waitFor(() => expect(heart.getAttribute('aria-pressed')).toBe('true'))
  })

  it('draws an uploaded icon with its Quick dial, or as soon as the account has it', async () => {
    // The test DOM loads no picture, which the tile would take for a broken one.
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false)
    const icon = (base64: string) => ({ data: `data:image/webp;base64,${base64}`, v: 1 })
    const dial = (id: string, slot: string) => ({
      id: `dial-${id}`,
      options: { icon: id, label: id, showIcon: true, url: 'https://example.com' },
      slot,
      type: 'quick-dial',
    })
    await seedPage(PAGE_SEEDS.settledInstall)
    server.putIcon('icon:early000', icon('YQ=='))
    server.put('layout', {
      v: 2,
      widgets: [dial('early000', 'bottom-left'), dial('late0000', 'bottom-right')],
    })
    await signIn()
    render(<App />)
    const picture = (id: string) =>
      screen.getByRole('link', { name: id }).querySelector('img')?.getAttribute('src')
    await waitFor(() => expect(picture('early000')).toBe(icon('YQ==').data))
    // As for any icon that is missing: the site's own.
    expect(picture('late0000')).toBe('https://example.com/favicon.ico')

    server.putIcon('icon:late0000', icon('Yg=='))
    const later = Date.now() + 31_000
    vi.spyOn(Date, 'now').mockImplementation(() => later)
    window.dispatchEvent(new Event('online'))
    await waitFor(() => expect(picture('late0000')).toBe(icon('Yg==').data))
  })

  it('stops when the page goes', async () => {
    await seedPage(PAGE_SEEDS.settledInstall)
    await signIn()
    render(<App />)
    await waitFor(() => expect(server.of('GET', '/v1/sync')).toHaveLength(1))
    act(cleanup)
    server.requests.length = 0
    await fakeBrowser.storage.sync.set({ layout: SYNC_LAYOUT })
    window.dispatchEvent(new Event('online'))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(server.requests).toEqual([])
  })

  it('leaves the page as it is while the server is down', async () => {
    await seedPage(PAGE_SEEDS.optionsWeatherBeside)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    await signIn()
    const before = await fakeBrowser.storage.sync.get(null)
    const { container } = render(<App />)
    await waitFor(() => expect(container.querySelectorAll('.widget-box')).toHaveLength(2))
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    await waitFor(async () =>
      expect(await fakeBrowser.storage.sync.get(null)).toEqual({
        ...before,
        onboarding: {
          ...PAGE_SEEDS.optionsWeatherBeside.onboarding,
          dismissed: [...PAGE_SEEDS.optionsWeatherBeside.onboarding.dismissed, 'sign-in-invite'],
        },
      }),
    )
    expect(screen.queryByRole('status', { name: /save/ })).toBeNull()

    press('Settings')
    fireEvent.click(await screen.findByRole('tab', { name: 'Account' }))
    expect(await screen.findByText('person@example.com')).toBeTruthy()
    expect(screen.getByText('Not synced yet')).toBeTruthy()
  })
})

describe('the question of a first sign-in', () => {
  /** This browser and the account hold different pages. */
  const seed = async (page: Parameters<typeof seedPage>[0] = PAGE_SEEDS.settledInstall) => {
    await seedPage({ ...page, layout: SYNC_LAYOUT })
    server.put('layout', exampleLayout())
    server.put('onboarding', { dismissed: [], welcomed: false })
    await signIn()
  }

  it('is asked over the page with the settings closed, and again after a reload', async () => {
    await seed()
    render(<App />)
    await findQuestion()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(await layout()).toEqual(SYNC_LAYOUT)

    act(cleanup)
    render(<App />)
    await findQuestion()
    expect(server.of('PUT', '/v1/sync')).toEqual([])
    expect(await layout()).toEqual(SYNC_LAYOUT)
  })

  it('is drawn once while the settings are open on Account, which says sync is paused', async () => {
    await seed()
    render(<App />)
    await findQuestion()
    press('Settings')
    fireEvent.click(await screen.findByRole('tab', { name: 'Account' }))

    expect(await screen.findByText('Sync is paused until you choose a page.')).toBeTruthy()
    expect(screen.getAllByRole('region', { name: 'Choose which page to keep' })).toHaveLength(1)
    // The panel places it, as there may be no room beside it.
    expect(question()?.parentElement).toBe(screen.getByRole('dialog', { name: 'Settings' }))
    // A press on it is not a press outside the panel.
    fireEvent.pointerDown(screen.getByText('This choice covers every setting and the Layout.'))
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy()
  })

  it('comes straight after signing in, and applies nothing until it is answered', async () => {
    await seedPage({ ...PAGE_SEEDS.settledInstall, layout: SYNC_LAYOUT })
    server.put('layout', exampleLayout())
    render(<App />)
    press('Settings')
    fireEvent.click(await screen.findByRole('tab', { name: 'Account' }))
    fireEvent.input(await screen.findByLabelText('Email'), {
      target: { value: 'person@example.com' },
    })
    fireEvent.submit(screen.getByRole('button', { name: 'Send code' }).closest('form')!)
    fireEvent.input(await screen.findByLabelText('Code'), { target: { value: '123456' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Sign in' }).closest('form')!)

    await findQuestion()
    expect(await layout()).toEqual(SYNC_LAYOUT)
    expect(server.of('PUT', '/v1/sync')).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))
    expect(question()).not.toBeNull()
  })

  it.each([
    ['Use synced layout', exampleLayout()],
    ['Use local layout', SYNC_LAYOUT],
  ])(
    'goes once %s is pressed, with that page on both sides and focus on Edit',
    async (name, kept) => {
      await seed()
      render(<App />)
      await findQuestion()
      screen.getByRole('button', { name }).focus()
      press(name)

      await waitFor(() => expect(question()).toBeNull())
      await waitFor(async () => expect(await layout()).toEqual(kept))
      await waitFor(() => expect(server.items.layout?.value).toEqual(kept))
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit' }))
      press('Settings')
      fireEvent.click(await screen.findByRole('tab', { name: 'Account' }))
      expect(await screen.findByText('Last synced today')).toBeTruthy()
    },
  )

  it('is reached by the keyboard before anything else on the page', async () => {
    await seed()
    const { container } = render(<App />)
    await findQuestion()
    expect(container.querySelector('button')?.textContent).toBe('Use local layout')
  })

  it('holds the welcome back until it is answered', async () => {
    await seed(PAGE_SEEDS.newInstall)
    render(<App />)
    await findQuestion()
    expect(screen.queryByRole('dialog')).toBeNull()

    press('Use local layout')
    expect(
      await screen.findByRole('dialog', { name: `${COPY['welcome.heading-prefix']}Lander` }),
    ).toBeTruthy()
    expect(question()).toBeNull()
  })

  it('holds the news back until it is answered', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(1100, 834, 40, 40),
    )
    await seed(PAGE_SEEDS.layoutNewsClockOnly)
    render(<App />)
    await findQuestion()
    expect(screen.queryByRole('note')).toBeNull()

    press('Use local layout')
    const note = await screen.findByRole('note')
    expect(within(note).getByText(COPY['news-layout.title'])).toBeTruthy()
    vi.restoreAllMocks()
  })

  it('has no note about accounts, during or after it', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(1100, 834, 40, 40),
    )
    await seed(PAGE_SEEDS.accountsNews)
    render(<App />)
    await findQuestion()
    expect(screen.queryByRole('note')).toBeNull()

    press('Use local layout')
    await waitFor(() => expect(question()).toBeNull())
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(screen.queryByRole('note')).toBeNull()
    vi.restoreAllMocks()
  })

  it('holds the tour back when someone signs in in another tab, and the tour goes on after', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(1100, 834, 40, 40),
    )
    await seedPage({ ...PAGE_SEEDS.newInstall, layout: SYNC_LAYOUT })
    server.put('layout', exampleLayout())
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: COPY['welcome.tour'] }))
    await screen.findByRole('note')

    await act(signIn)
    await findQuestion()
    expect(screen.queryByRole('note')).toBeNull()

    press('Use local layout')
    expect(await screen.findByRole('note')).toBeTruthy()
    vi.restoreAllMocks()
  })
})
