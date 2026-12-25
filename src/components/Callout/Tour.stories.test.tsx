import { act, fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { App } from '@/entrypoints/newtab/App'
import { COPY } from '@/onboarding/copy'

import * as stories from './Tour.stories'

type StoryName = Exclude<keyof typeof stories, 'default'>

type Seeded = { beforeEach: () => Promise<(() => void) | void> }

const fetchSpy = vi.fn()

beforeEach(() => {
  fetchSpy.mockReset()
  vi.stubGlobal('fetch', fetchSpy)
  vi.stubGlobal('matchMedia', (query: string) => ({
    addEventListener: () => {},
    matches: query.includes('prefers-reduced-motion'),
    removeEventListener: () => {},
  }))
  // The test DOM has no layout: everything is drawn at one place, enough to be found.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(1100, 834, 40, 40),
  )
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute('style')
})

/** Seeds a story's storage as Storybook does, with a stand-in for the network put back after. */
async function seed(name: StoryName) {
  const restore = await (stories[name] as unknown as Seeded).beforeEach()
  if (restore) restore()
  vi.stubGlobal('fetch', fetchSpy)
}

const title = () => screen.queryByRole('note')?.querySelector('strong')?.textContent
const progress = () => screen.queryByRole('note')?.querySelector('.callout__progress')?.textContent

/** What a story's `play` does: answer the welcome, then Next until the stop. */
async function takeTour(stop?: string) {
  fireEvent.click(await screen.findByRole('button', { name: COPY['welcome.tour'] }))
  await screen.findByRole('note')
  for (let presses = 0; stop !== undefined && title() !== stop && presses < 10; presses += 1) {
    fireEvent.click(screen.getByRole('note').querySelector('.callout__action') ?? document.body)
    await act(async () => {})
  }
}

const STOPS = [
  ['Edit', COPY['tour-edit.title'], COPY['tour-edit.body'], '1 of 4'],
  ['EditInFirefox', COPY['tour-edit.title'], COPY['tour-edit.body'], '1 of 4'],
  ['AddStop', COPY['tour-add.title'], COPY['tour-add.body'], '2 of 4'],
  ['BackgroundStop', COPY['tour-photos.title'], COPY['tour-photos.body'], '3 of 4'],
  ['SignInStop', COPY['sign-in-invite.title'], COPY['news-accounts.body'], '4 of 4'],
  ['Setup', COPY['tour-add.title'], COPY['tour-add.body'], '2 of 4'],
  ['ClockAndWeather', COPY['tour-add.title'], COPY['tour-add.body'], '2 of 4'],
  ['EmptyPage', COPY['tour-add.title'], COPY['tour-add.body'], '2 of 4'],
  ['NewerLayout', COPY['tour-edit.title'], COPY['tour-edit.read-only-body'], '1 of 3'],
] as const

describe('the tour stories', () => {
  it.each(STOPS)(
    '%s is reached by the welcome and Next with its copy: %s, %s',
    async (name, wanted, body, count) => {
      // Storybook's build reads the browser from the story; this one reads the environment.
      if (name === 'EditInFirefox') vi.stubEnv('BROWSER', 'firefox')
      await seed(name)
      render(<App />)

      await takeTour(wanted)

      expect(title()).toBe(wanted)
      expect(screen.getByRole('note').textContent).toContain(body)
      expect(progress()).toBe(count)
      if (title() === COPY['tour-edit.title'] && name !== 'NewerLayout') {
        const text = screen.getByRole('note').textContent
        expect(text?.includes(COPY['tour-edit.chrome-bar'])).toBe(name === 'Edit')
      }
      if (name === 'AddStop') {
        expect(screen.getByRole('note').textContent).toContain(COPY['tour-add.body'])
      }
      if (name === 'Setup') {
        expect(screen.getByRole('note').textContent).toContain(COPY['tour-add.setup'])
      }
      if (name === 'BackgroundStop') {
        expect(screen.getByRole('note').textContent).toContain(COPY['tour-photos.body'])
      }
      if (name === 'NewerLayout') {
        expect(screen.getByRole('note').textContent).toContain(COPY['tour-edit.read-only-body'])
      }
      expect(fetchSpy).not.toHaveBeenCalled()
    },
  )

  it('Welcome is the welcome of a new install, with no note and nothing fetched', async () => {
    await seed('Welcome')
    render(<App />)

    expect(
      await screen.findByRole('dialog', { name: `${COPY['welcome.heading-prefix']}Lander` }),
    ).toBeTruthy()
    expect(screen.queryByRole('note')).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('shows the welcome at 1440 and 390', () => {
    expect(stories.Welcome.globals).toEqual({ viewport: { value: 'laptop1440' } })
    expect(stories.WelcomePhone.globals).toEqual({ viewport: { value: 'phone390' } })
  })

  it('Add has the menu open by itself', async () => {
    await seed('AddStop')
    render(<App />)

    await takeTour(COPY['tour-add.title'])

    expect(screen.getByRole('menu', { name: 'Add a widget' })).toBeTruthy()
  })

  it('SkippedWelcome has no note after Skip', async () => {
    await seed('SkippedWelcome')
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: COPY['welcome.close'] }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByRole('note')).toBeNull()
  })

  it('DismissedMidTour has no note and no edit mode after Dismiss', async () => {
    await seed('DismissedMidTour')
    render(<App />)
    await takeTour(COPY['tour-add.title'])

    fireEvent.click(screen.getByRole('button', { name: COPY['callout.dismiss'] }))
    await act(async () => {})

    expect(screen.queryByRole('note')).toBeNull()
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy()
  })

  it.each(['StrayPressAtEdit', 'StrayPressAtAdd', 'StrayPressAtBackground'] as const)(
    '%s shows the warning without ending its stop',
    async (name) => {
      await seed(name)
      render(<App />)
      const stop =
        name === 'StrayPressAtAdd'
          ? COPY['tour-add.title']
          : name === 'StrayPressAtBackground'
            ? COPY['tour-photos.title']
            : COPY['tour-edit.title']
      await takeTour(stop)

      const press = new Event('pointerdown', { bubbles: true, cancelable: true }) as PointerEvent
      Object.defineProperty(press, 'button', { value: 0 })
      fireEvent(document.body, press)

      expect(press.defaultPrevented).toBe(true)
      expect(screen.getByRole('dialog', { name: 'Leave the tour?' })).toBeTruthy()
      expect(screen.getByRole('note').textContent).toContain(stop)
      if (name === 'StrayPressAtAdd') {
        expect(screen.getByRole('menu', { name: 'Add a widget' })).toBeTruthy()
      }
      if (name === 'StrayPressAtBackground') {
        expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy()
      }
      expect(fetchSpy).not.toHaveBeenCalled()
    },
  )

  it('has a story for every stop of the tour', () => {
    expect(Object.keys(stories).filter((name) => name !== 'default')).toEqual(
      expect.arrayContaining(['Welcome', 'Edit', 'AddStop', 'BackgroundStop']),
    )
  })
})
