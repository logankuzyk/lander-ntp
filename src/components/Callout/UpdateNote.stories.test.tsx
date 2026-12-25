import { fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { App } from '@/entrypoints/newtab/App'
import { COPY } from '@/onboarding/copy'

import * as stories from './UpdateNote.stories'

type StoryName = Exclude<keyof typeof stories, 'default'>

type Seeded = { beforeEach: () => Promise<(() => void) | void> }

const fetchSpy = vi.fn()

beforeEach(() => {
  fetchSpy.mockReset()
  vi.stubGlobal('fetch', fetchSpy)
  // The test DOM has no layout: everything is drawn at one place, enough to be found.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(1100, 834, 40, 40),
  )
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute('style')
})

/** Seeds a story's storage as Storybook does, with a stand-in for the network put back after. */
async function seed(name: StoryName) {
  const restore = await (stories[name] as unknown as Seeded).beforeEach()
  if (restore) restore()
  vi.stubGlobal('fetch', fetchSpy)
}

describe('the update note stories', () => {
  it.each([
    ['ClockAndWeather', 1],
    ['ClockOnly', 1],
    ['WeatherOnly', 0],
    ['BothOff', 0],
  ] as const)(
    '%s draw the note at the Edit button, with %i Clock(s) and nothing fetched',
    async (name, clocks) => {
      await seed(name)
      const { container } = render(<App />)

      const note = await screen.findByRole('note')
      expect(note.textContent).toContain(COPY['news-layout.title'])
      expect(note.textContent).toContain(COPY['news-layout.body'])
      expect(note.classList.contains('callout--beside')).toBe(true)
      await waitFor(() => expect(container.querySelector('.slots')).not.toBeNull())
      expect(container.querySelectorAll('[data-callout-target="widget:clock"]')).toHaveLength(
        clocks,
      )
      expect(fetchSpy).not.toHaveBeenCalled()
    },
  )

  it('BothOff has an empty page', async () => {
    await seed('BothOff')
    const { container } = render(<App />)

    await screen.findByRole('note')
    await waitFor(() => expect(container.querySelector('.slots')).not.toBeNull())
    expect(container.querySelector('.widget-box')).toBeNull()
  })

  it('WalkFirstStop is reached by pressing Show me, without changing the page', async () => {
    await seed('WalkFirstStop')
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: COPY['news.show-me'] }))

    expect(await screen.findByText(COPY['tour-edit.title'])).toBeTruthy()
    expect(screen.getByText(COPY['tour-edit.body'])).toBeTruthy()
    expect(screen.getByRole('button', { name: COPY['tour.next'] })).toBeTruthy()
    expect(screen.queryByRole('button', { name: COPY['tour.done'] })).toBeNull()
  })

  it('NewInstallNoNote has the welcome and, once it is skipped, no note', async () => {
    await seed('NewInstallNoNote')
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: COPY['welcome.close'] }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByRole('note')).toBeNull()
  })
})
