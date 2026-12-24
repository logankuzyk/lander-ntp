import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { App } from '@/entrypoints/newtab/App'
import { COPY } from '@/onboarding/copy'
import { onboardingItem } from '@/onboarding/storage'
import { PAGE_SEEDS, seedPage } from '@/test/seed'

import * as stories from './Update.stories'

type StoryName = Exclude<keyof typeof stories, 'default'>
type Seeded = { beforeEach: () => Promise<(() => void) | void> }

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
  vi.stubGlobal('matchMedia', () => ({
    addEventListener: () => {},
    matches: true,
    removeEventListener: () => {},
  }))
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(1100, 834, 40, 40),
  )
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute('style')
})

async function seed(name: StoryName) {
  const restore = await (stories[name] as unknown as Seeded).beforeEach()
  restore?.()
  vi.stubGlobal('fetch', vi.fn())
}

const title = () => screen.queryByRole('note')?.querySelector('strong')?.textContent
const next = () => fireEvent.click(screen.getByRole('button', { name: COPY['tour.next'] }))

/** To the stop about the new Widgets, past the two before it. */
async function startWalk() {
  fireEvent.click(await screen.findByRole('button', { name: COPY['news.show-me'] }))
  await waitFor(() => expect(title()).toBe(COPY['tour-edit.title']))
  next()
  await waitFor(() => expect(title()).toBe(COPY['news-photo-details.title']))
  next()
  await waitFor(() => expect(title()).toBe(COPY['news-widgets-add.title']))
}

describe('the phase three update stories', () => {
  it('start from the note for 0.3.0, in the words the owner wrote', async () => {
    await seed('Edit')
    render(<App />)

    const note = await screen.findByRole('note')
    expect(note.textContent).toContain('Your layout is now fully customizable')
    expect(note.textContent).toContain(
      'Add, remove and drag widgets in edit mode, with four new ones to choose from.',
    )
    expect(vi.mocked(fetch)).not.toHaveBeenCalled()
  })

  it('WidgetsInAdd opens Add and marks the four new Widget choices', async () => {
    await seed('WidgetsInAdd')
    const { container } = render(<App />)
    await startWalk()

    await waitFor(() =>
      expect(document.querySelector('[data-edit-toggle]')?.getAttribute('aria-pressed')).toBe(
        'true',
      ),
    )
    const menu = await screen.findByRole('menu', { name: 'Add a widget' })
    await waitFor(() => expect(menu.querySelectorAll('.new-mark')).toHaveLength(4))
    for (const type of ['date', 'analog-clock', 'bookmarks', 'quick-dial']) {
      expect(menu.querySelector(`[data-callout-target="menu:${type}"] .new-mark`)).toBeTruthy()
    }
    expect(vi.mocked(fetch)).not.toHaveBeenCalled()
    expect(container.querySelector('.slots')).toBeTruthy()
  })

  it('WidgetsAtLimit still opens Add and shows the Widget limit line', async () => {
    await seed('WidgetsAtLimit')
    render(<App />)
    await startWalk()

    expect(await screen.findByRole('menu', { name: 'Add a widget' })).toBeTruthy()
    expect(screen.getByText(/That's all 8 widgets\. Remove one to add another\./)).toBeTruthy()
    expect(vi.mocked(fetch)).not.toHaveBeenCalled()
  })

  it('Heart opens photo details quietly and points at the favourite heart', async () => {
    await seed('Heart')
    render(<App />)
    await startWalk()
    fireEvent.click(
      within(screen.getByRole('note')).getByRole('button', { name: COPY['tour.next'] }),
    )

    const details = await screen.findByRole('dialog', { name: 'Photo details' })
    expect(details.querySelector('[data-callout-target="photo-heart"]')).toBeTruthy()
    expect(screen.getByRole('note').textContent).toContain(COPY['news-photo-heart.title'])
    expect(screen.getByRole('note').textContent).toContain(COPY['news-photo-heart.body'])
    expect(document.querySelector('[data-edit-toggle]')?.getAttribute('aria-pressed')).toBe('false')
    expect(vi.mocked(fetch)).not.toHaveBeenCalled()
  })

  it('Background opens Settings on its Background tab after the heart stop', async () => {
    await seed('Background')
    render(<App />)
    await startWalk()
    fireEvent.click(
      within(screen.getByRole('note')).getByRole('button', { name: COPY['tour.next'] }),
    )
    fireEvent.click(
      within(await screen.findByRole('note')).getByRole('button', { name: COPY['tour.next'] }),
    )

    const settings = await screen.findByRole('dialog', { name: 'Settings' })
    expect(screen.getByRole('note').textContent).toContain(COPY['news-background.title'])
    expect(screen.getByRole('note').textContent).toContain(COPY['news-background.body'])
    await waitFor(() =>
      expect(
        within(settings)
          .getByRole('tab', { name: /Background/ })
          .getAttribute('aria-selected'),
      ).toBe('true'),
    )
    expect(vi.mocked(fetch)).not.toHaveBeenCalled()
  })

  it('keeps focus on Next from stop to stop, whatever opens and closes around it', async () => {
    await seed('Edit')
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: COPY['news.show-me'] }))
    for (const stop of [
      COPY['tour-edit.title'],
      COPY['news-photo-details.title'],
      COPY['news-widgets-add.title'],
      COPY['news-photo-heart.title'],
    ]) {
      await waitFor(() => expect(title()).toBe(stop))
      const button = screen.getByRole('button', { name: COPY['tour.next'] })
      await waitFor(() => expect(document.activeElement, stop).toBe(button))
      next()
    }
    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeTruthy()
  })

  it('a colour background skips the two stops about a photo', async () => {
    await seedPage(PAGE_SEEDS.colourDark)
    await onboardingItem.setRemoteValue({ dismissed: [], welcomed: true })
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: COPY['news.show-me'] }))
    await waitFor(() => expect(title()).toBe(COPY['tour-edit.title']))
    vi.useFakeTimers()
    const nextAndWait = async () => {
      next()
      await act(async () => {})
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_500)
      })
    }
    await nextAndWait()
    expect(title()).toBe(COPY['news-widgets-add.title'])
    await nextAndWait()

    const settings = screen.getByRole('dialog', { name: 'Settings' })
    expect(
      within(settings)
        .getByRole('tab', { name: /Background/ })
        .getAttribute('aria-selected'),
    ).toBe('true')
    expect(vi.mocked(fetch)).not.toHaveBeenCalled()
  })
})
