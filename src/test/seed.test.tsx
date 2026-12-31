import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { browser } from 'wxt/browser'

import { App } from '@/entrypoints/newtab/App'
import { COPY } from '@/onboarding/copy'
import { MANIFEST_CACHE_SHAPE, manifestCache } from '@/photos/storage'
import { LARGE_SIZE, SMALL_SIZE } from '@/settings/widgetSize'
import { SYNC_LAYOUT } from '@/sync/shapes/fixtures'

import { STORY_PHOTOS } from './fixtures'
import { device } from './permissions'
import {
  PAGE_SEEDS,
  type PageSeed,
  seedPage,
  stubAccount,
  type WeatherBoxSize,
  weatherSetupSeed,
  weatherStateSeed,
} from './seed'

const fetchSpy = vi.fn()

/** The photo on screen: the topmost background layer's full-resolution source. */
const shownPhoto = async () =>
  (
    await waitFor(() => {
      const images = document.querySelectorAll<HTMLImageElement>('.background__full')
      const top = images[images.length - 1]
      if (!top) throw new Error('no photo rendered yet')
      return top
    })
  ).getAttribute('src')

/** Every page starts on the first story photo, not a random one. */
const expectFirstStoryPhoto = async () => {
  const [first] = STORY_PHOTOS
  expect(await shownPhoto()).toBe(new URL(first?.sizes[0]?.url ?? '', location.href).href)
  expect(screen.getByText(first?.location ?? '')).toBeTruthy()
}

beforeEach(() => {
  fetchSpy.mockReset()
  vi.stubGlobal('fetch', fetchSpy)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute('style')
})

/** Each box on the page as [type, Slot, size], in the order of the document. */
const boxes = (container: ParentNode) =>
  [...container.querySelectorAll<HTMLElement>('.widget-box')].map((box) => [
    box.dataset.widget,
    box.dataset.slot,
    box.dataset.size,
  ])

const SIZE = { largest: String(LARGE_SIZE), smallest: String(SMALL_SIZE), starting: '1' } as const

describe('the page stories', () => {
  it.each([
    ['everyWidgetOnPhoto', undefined, false],
    ['everyWidgetOnDarkColour', '#1d3557', false],
    ['everyWidgetOnLightColour', '#f2e8cf', false],
    ['everyWidgetEditingOnLightColour', '#f2e8cf', true],
    ['everyWidgetAtTheLimit', undefined, false],
  ] as const)(
    'seed the %s page with every Widget and Weather reading without requests',
    async (name, colour, editing) => {
      const seed = (PAGE_SEEDS as Record<string, PageSeed>)[name]
      expect(seed).toBeDefined()
      await seedPage(seed)
      const { container } = render(<App />)
      if (editing) fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))

      const expectedCount = name === 'everyWidgetAtTheLimit' ? 8 : 6
      await waitFor(() =>
        expect(container.querySelectorAll('.widget-box')).toHaveLength(expectedCount),
      )
      expect(
        [...container.querySelectorAll<HTMLElement>('.widget-box')].map(
          (box) => box.dataset.widget,
        ),
      ).toEqual(
        expect.arrayContaining([
          'clock',
          'date',
          'analog-clock',
          'bookmarks',
          'weather',
          'quick-dial',
        ]),
      )
      expect((await screen.findByRole('region', { name: 'Weather' })).textContent).toContain('13°')
      if (colour)
        expect(container.querySelector('.background')?.getAttribute('style')).toContain(colour)
      expect(container.querySelector('.slots--editing') !== null).toBe(editing)
      expect(fetchSpy).not.toHaveBeenCalled()
    },
  )

  it('seeds the current manifest cache shape so the page does not revalidate', async () => {
    await seedPage()

    expect((await manifestCache.getValue())?.shape).toBe(MANIFEST_CACHE_SHAPE)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('give a new install the welcome over the photo', async () => {
    await seedPage(PAGE_SEEDS.newInstall)
    render(<App />)

    expect(
      await screen.findByRole('dialog', { name: `${COPY['welcome.heading-prefix']}Lander` }),
    ).toBeTruthy()
    await expectFirstStoryPhoto()
    expect(
      within(screen.getByRole('dialog'))
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['', 'Show me around', 'Sign in/sign up'])
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('give the sign-in invite a locally remembered change beside Settings, with nothing fetched', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(1376, 834, 40, 40),
    )
    await seedPage(PAGE_SEEDS.signInInvite)
    render(<App />)
    const note = await screen.findByRole('note')
    expect(note.textContent).toContain('Sync your layout')
    expect(within(note).getByRole('button', { name: 'Sign in' })).toBeTruthy()
    expect(note.dataset.side).toBe('above')
    await expectFirstStoryPhoto()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('give a settled install the clock and the photo, and nothing else', async () => {
    await seedPage(PAGE_SEEDS.settledInstall)
    const { container } = render(<App />)

    await waitFor(() => expect(container.querySelector('time')).not.toBeNull())
    await expectFirstStoryPhoto()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('note')).toBeNull()
    expect(screen.queryByRole('region', { name: 'Weather' })).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('give Weather on the reading it is seeded with', async () => {
    await seedPage(PAGE_SEEDS.weatherOn)
    render(<App />)

    const weather = await screen.findByRole('region', { name: 'Weather' })
    expect(weather.textContent).toContain('13°')
    await expectFirstStoryPhoto()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('note')).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it.each([
    ['dark', PAGE_SEEDS.colourDark, '#1d3557', 'light'],
    ['mid', PAGE_SEEDS.colourMid, '#a8dadc', 'dark'],
    ['light', PAGE_SEEDS.colourLight, '#f2e8cf', 'dark'],
  ] as const)(
    'draw the %s colour story from storage in Edit mode without requests',
    async (_name, seed, colour, ink) => {
      await seedPage(seed)
      const { container } = render(<App />)
      fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
      await waitFor(() => expect(container.querySelector('.background')).not.toBeNull())

      expect(container.querySelector('.background')?.getAttribute('style')).toContain(colour)
      expect(container.querySelector('.slots--editing')).not.toBeNull()
      expect(container.querySelector('time')).not.toBeNull()
      expect(container.querySelector('[data-widget="weather"]')).not.toBeNull()
      expect(container.querySelector('.app')?.getAttribute('data-ink')).toBe(ink)
      expect(fetchSpy).not.toHaveBeenCalled()
    },
  )

  it('keeps the Settings panel dark in the colour story', async () => {
    await seedPage(PAGE_SEEDS.colourWithSettingsOpen)
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Settings' }))

    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeTruthy()
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

describe('the first sign-in stories’ seeds', () => {
  it.each(['twoPages', 'twoPagesLongEmail'] as const)(
    'give %s the question over the page, answered in memory',
    async (name) => {
      const seed = PAGE_SEEDS[name]
      await seedPage(seed)
      const restore = stubAccount({ email: seed.account, layout: SYNC_LAYOUT })
      const { container } = render(<App />)

      expect(
        await screen.findByRole('dialog', { name: 'Choose which layout to keep' }),
      ).toBeTruthy()
      await waitFor(() =>
        expect(boxes(container)).toEqual([
          ['weather', 'top-left', SIZE.starting],
          ['clock', 'middle-centre', SIZE.starting],
        ]),
      )
      fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
      fireEvent.click(await screen.findByRole('tab', { name: 'Account' }))
      expect(await screen.findByText(seed.account)).toBeTruthy()
      expect(fetchSpy).not.toHaveBeenCalled()
      restore()
    },
  )
})

describe('the tour stories’ seeds', () => {
  it('give a new install the Clock and a Weather for Victoria, and no setup button', async () => {
    await seedPage(PAGE_SEEDS.tourClockAndWeather)
    const { container } = render(<App />)

    expect(
      await screen.findByRole('dialog', { name: `${COPY['welcome.heading-prefix']}Lander` }),
    ).toBeTruthy()
    expect((await screen.findByRole('region', { name: 'Weather' })).textContent).toContain('13°')
    expect(boxes(container)).toEqual([
      ['weather', 'top-right', '1'],
      ['clock', 'middle-centre', '1'],
    ])
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('give a new install a Weather waiting for a place: its setup button, and no Clock', async () => {
    await seedPage(PAGE_SEEDS.tourWeatherWaiting)
    const { container } = render(<App />)

    expect(
      await screen.findByRole('dialog', { name: `${COPY['welcome.heading-prefix']}Lander` }),
    ).toBeTruthy()
    await waitFor(() =>
      expect(container.querySelector('[data-callout-target="setup"]')).not.toBeNull(),
    )
    expect(boxes(container)).toEqual([['weather', 'top-right', '1']])
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('give a new install an empty page when the Clock and the Weather are off', async () => {
    await seedPage(PAGE_SEEDS.tourEmptyPage)
    const { container } = render(<App />)

    expect(
      await screen.findByRole('dialog', { name: `${COPY['welcome.heading-prefix']}Lander` }),
    ).toBeTruthy()
    await waitFor(() => expect(container.querySelector('.slots')).not.toBeNull())
    expect(boxes(container)).toEqual([])
  })
})

describe('the Slots stories', () => {
  it('give a new install the Clock in the middle, and nothing else', async () => {
    await seedPage(PAGE_SEEDS.slotsNewInstall)
    const { container } = render(<App />)

    await waitFor(() => expect(container.querySelector('.slots')).not.toBeNull())
    expect(boxes(container)).toEqual([['clock', 'middle-centre', '1']])
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('give an updated user the Weather in the top right corner and the Clock where it was', async () => {
    await seedPage(PAGE_SEEDS.slotsUpdatedClockAndWeather)
    const { container } = render(<App />)

    const weather = await screen.findByRole('region', { name: 'Weather' })
    expect(weather.textContent).toContain('13°')
    expect(boxes(container)).toEqual([
      ['weather', 'top-right', '1'],
      ['clock', 'middle-centre', '1'],
    ])
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('give the Clock with seconds, in the middle', async () => {
    await seedPage(PAGE_SEEDS.slotsClockWithSeconds)
    const { container } = render(<App />)

    await waitFor(() => expect(container.querySelector('.slots')).not.toBeNull())
    expect(boxes(container)).toEqual([['clock', 'middle-centre', '1']])
    expect(container.querySelector('.clock__time')?.textContent).toMatch(/^\d{1,2}:\d{2}:\d{2}$/)
  })

  it('give an empty page when the Clock and the Weather are off', async () => {
    await seedPage(PAGE_SEEDS.slotsEmpty)
    const { container } = render(<App />)

    await waitFor(() => expect(container.querySelector('.slots')).not.toBeNull())
    expect(boxes(container)).toEqual([])
  })

  it('give eight Widgets from a stored Layout, each Weather with its reading', async () => {
    await seedPage(PAGE_SEEDS.slotsEightWidgets)
    const { container } = render(<App />)

    await waitFor(() => expect(screen.getAllByRole('region', { name: 'Weather' })).toHaveLength(4))
    expect(boxes(container)).toHaveLength(8)
    expect(container.querySelectorAll('.clock')).toHaveLength(4)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('give nine Widgets from a stored Layout over the Widget limit, every one drawn', async () => {
    await seedPage(PAGE_SEEDS.slotsNineWidgets)
    const { container } = render(<App />)

    await waitFor(() => expect(screen.getAllByRole('region', { name: 'Weather' })).toHaveLength(5))
    expect(boxes(container)).toHaveLength(9)
    expect(container.querySelectorAll('.clock')).toHaveLength(4)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('give the full column’s Widgets in their Slots, from the top down', async () => {
    await seedPage(PAGE_SEEDS.slotsFullColumn)
    const { container } = render(<App />)

    await screen.findByRole('region', { name: 'Weather' })
    expect(boxes(container)).toEqual([
      ['weather', 'top-centre', '1'],
      ['clock', 'middle-centre', '1'],
      ['clock', 'middle-centre', '1'],
      ['analog-clock', 'bottom-centre', '1'],
    ])
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('give a Layout stored in cells the Slots its Widgets were in, and store nothing', async () => {
    await seedPage(PAGE_SEEDS.slotsFromCells)
    const { container } = render(<App />)

    await screen.findByRole('region', { name: 'Weather' })
    expect(boxes(container)).toEqual([
      ['weather', 'top-right', '1'],
      ['analog-clock', 'middle-left', '1'],
      ['clock', 'middle-centre', '1'],
      ['date', 'bottom-left', '1'],
    ])
    expect((await browser.storage.sync.get('layout')).layout).toEqual(
      PAGE_SEEDS.slotsFromCells.rawLayout,
    )
  })
})

describe('the Slots editing stories', () => {
  /** What each story's play does: wait for the page, then press Edit. */
  const startEditing = async () => {
    // The Edit button is there at once; the Slots wait for the stored settings and Layout.
    await waitFor(() => expect(document.querySelector('.slots')).not.toBeNull())
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
  }

  it('give two Widgets, each in a frame with its name', async () => {
    await seedPage(PAGE_SEEDS.slotsUpdatedClockAndWeather)
    const { container } = render(<App />)

    await startEditing()

    expect(screen.getByRole('button', { name: 'Done' }).getAttribute('aria-pressed')).toBe('true')
    expect(container.querySelector('.slots--editing')).not.toBeNull()
    expect(
      (await screen.findAllByRole('group')).map((frame) => frame.getAttribute('aria-label')),
    ).toEqual(['Weather, Victoria', 'Clock'])
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('give two Weathers frames that say which place each is for', async () => {
    await seedPage(PAGE_SEEDS.slotsTwoWeathers)
    render(<App />)

    await startEditing()

    expect(
      (await screen.findAllByRole('group')).map((frame) => frame.getAttribute('aria-label')),
    ).toEqual(['Weather, Victoria', 'Weather, Vancouver'])
    await waitFor(() =>
      expect(
        [...document.querySelectorAll('.weather__temperature')].map((t) => t.textContent),
      ).toEqual(['13°', '9°']),
    )
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('give no frame when there is no Widget', async () => {
    await seedPage(PAGE_SEEDS.slotsEmpty)
    const { container } = render(<App />)

    await startEditing()

    expect(container.querySelector('.slots--editing')).not.toBeNull()
    expect(screen.queryByRole('group')).toBeNull()
  })

  it('can put focus on the first frame, which is a tab stop', async () => {
    await seedPage(PAGE_SEEDS.slotsUpdatedClockAndWeather)
    render(<App />)
    await startEditing()

    const [first] = await screen.findAllByRole('group')
    first?.focus()

    expect(document.activeElement).toBe(first)
    expect(first?.getAttribute('aria-label')).toBe('Weather, Victoria')
  })
})

describe('the Weather setup stories', () => {
  const SIZES: WeatherBoxSize[] = ['smallest', 'starting', 'largest']

  it.each(SIZES)(
    'give a Weather with no place the setup button at %s, asking nothing',
    async (size) => {
      await seedPage(weatherSetupSeed(size))
      const { container } = render(<App />)

      const button = await screen.findByRole('button', { name: 'Weather, Choose a place' })
      expect(button.textContent).toBe('WeatherChoose a place')
      expect(boxes(container)).toEqual([['weather', 'top-right', SIZE[size]]])
      expect(container.querySelector('.widget-box')?.children).toHaveLength(1)
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(fetchSpy).not.toHaveBeenCalled()
    },
  )

  it('open the options at the place search when the button is pressed, asking nothing', async () => {
    await seedPage(weatherSetupSeed('starting'))
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: 'Weather, Choose a place' }))

    expect(screen.getByRole('dialog', { name: 'Weather options' })).toBeTruthy()
    expect(document.activeElement).toBe(
      screen.getByRole('combobox', { name: 'Search for a place' }),
    )
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

describe('the Weather setup stories for the browser’s permissions', () => {
  const SIZES: WeatherBoxSize[] = ['smallest', 'starting', 'largest']
  const stories = (container: ParentNode) =>
    [...container.querySelectorAll('.widget-setup')].map((button) => button.textContent)

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it.each(SIZES)(
    'give a Weather on Firefox, with a place and no agreement, the button to allow sending it at %s, asking nothing',
    async (size) => {
      vi.stubEnv('BROWSER', 'firefox')
      const contains = vi.spyOn(browser.permissions, 'contains').mockResolvedValue(false as never)
      const request = vi.spyOn(browser.permissions, 'request')
      await seedPage(weatherSetupSeed(size, 'consent'))
      const { container } = render(<App />)

      const button = await screen.findByRole('button', {
        name: 'Weather, Allow sending your place',
      })
      expect(button.textContent).toBe('WeatherAllow sending your place')
      expect(boxes(container)).toEqual([['weather', 'top-right', SIZE[size]]])
      expect(stories(container)).toHaveLength(1)
      expect(contains).toHaveBeenCalled()
      expect(request).not.toHaveBeenCalled()
      expect(fetchSpy).not.toHaveBeenCalled()
    },
  )

  it.each(SIZES)(
    'give a Weather that follows the device, where the location is not allowed, the button to allow it at %s, asking nothing',
    async (size) => {
      const here = device('prompt')
      await seedPage(weatherSetupSeed(size, 'location'))
      const { container } = render(<App />)

      const button = await screen.findByRole('button', { name: 'Weather, Allow location' })
      expect(button.textContent).toBe('WeatherAllow location')
      expect(boxes(container)).toEqual([['weather', 'top-right', SIZE[size]]])
      expect(stories(container)).toHaveLength(1)
      expect(here.getCurrentPosition).not.toHaveBeenCalled()
      expect(fetchSpy).not.toHaveBeenCalled()
    },
  )
})

// Last, because a Weather left loading keeps its request under way for the rest of the file.
describe('the Weather state stories', () => {
  const SIZES: WeatherBoxSize[] = ['smallest', 'starting', 'largest']
  const panel = () => document.querySelector('.widget-state')

  it.each(SIZES)(
    'give a Weather that is switched off the off panel at %s, asking nothing',
    async (size) => {
      await seedPage(weatherStateSeed('off', size))
      const { container } = render(<App />)

      await waitFor(() => expect(panel()?.getAttribute('data-state')).toBe('off'))
      expect(panel()?.textContent).toBe('WeatherSwitched off for now')
      expect(boxes(container)).toEqual([['weather', 'top-right', SIZE[size]]])
      expect(fetchSpy).not.toHaveBeenCalled()
    },
  )

  it.each(SIZES)(
    'give a Weather that cannot reach the forecast the failed panel at %s',
    async (size) => {
      fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'))
      await seedPage(weatherStateSeed('failed', size))
      const { container } = render(<App />)

      await waitFor(() => expect(panel()?.getAttribute('data-state')).toBe('failed'))
      expect(panel()?.textContent).toBe("WeatherCan't reach the forecast")
      expect(boxes(container)).toEqual([['weather', 'top-right', SIZE[size]]])
    },
  )

  it.each(SIZES)(
    'give a Weather that is loading the loading panel at %s, after a moment',
    async (size) => {
      let release!: (response: unknown) => void
      fetchSpy.mockReturnValue(new Promise((resolve) => (release = resolve)))
      try {
        await seedPage(weatherStateSeed('loading', size))
        const { container } = render(<App />)

        await waitFor(() => expect(container.querySelector('.widget-box')).not.toBeNull())
        expect(panel()).toBeNull()
        await waitFor(() => expect(panel()?.getAttribute('data-state')).toBe('loading'))
        expect(panel()?.textContent).toBe('WeatherLoading')
        expect(boxes(container)).toEqual([['weather', 'top-right', SIZE[size]]])
      } finally {
        // Let the request end, so it is not left under way for the next test of this place.
        release({ ok: false })
      }
    },
  )
})
