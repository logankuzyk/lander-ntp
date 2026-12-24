import { act, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { browser } from 'wxt/browser'

import { Slots } from '@/components/Slots/Slots'
import { checkLayout, deriveLayout } from '@/layout/slots'
import { MANIFEST_CACHE_SHAPE, manifestCache } from '@/photos/storage'
import { DEFAULT_SETTINGS, type Settings, type WeatherSettings } from '@/settings/schema'
import { makeManifest, makePhoto } from '@/test/fixtures'
import { devicePosition } from '@/weather/deviceLocation'
import { cacheKey, type Weather } from '@/weather/openMeteo'
import { weatherReadings } from '@/weather/storage'
import { MAX_AGE_MS, MAX_STALE_MS, weatherSource } from '@/weather/weatherSource'
import { pageValues } from '@/widgetSystem/fromSettings'
import { defaultOptions, readOptions } from '@/widgetSystem/options'
import { WidgetBox } from '@/widgetSystem/WidgetBox'

import { weatherDefinition } from './definition'
import { weatherReadingsInUse } from './readingsInUse'

const PLACE = { latitude: 48.43, longitude: -123.37, name: 'Victoria' }

/** Only the location line is shown, so the page says which place it is drawing. */
const ONLY_LOCATION: WeatherSettings['fields'] = [
  { id: 'location', shown: true },
  { id: 'highLow', shown: false },
  { id: 'sun', shown: false },
  { id: 'condition', shown: false },
  { id: 'feelsLike', shown: false },
]

const ON: WeatherSettings = {
  ...DEFAULT_SETTINGS.weather,
  enabled: true,
  fields: ONLY_LOCATION,
  place: PLACE,
}

const READING: Weather = {
  code: 0,
  feelsLike: 3,
  high: 8,
  isDay: true,
  low: 1,
  sunrise: '2026-10-01T07:13',
  sunset: '2026-10-01T18:51',
  temperature: 5,
}

/** A forecast response with the given temperature. */
const forecast = (temperature: number) => ({
  json: () =>
    Promise.resolve({
      current: {
        apparent_temperature: temperature,
        is_day: 1,
        temperature_2m: temperature,
        weather_code: 0,
      },
      daily: {
        sunrise: ['2026-10-01T07:13'],
        sunset: ['2026-10-01T18:51'],
        temperature_2m_max: [temperature],
        temperature_2m_min: [temperature],
      },
    }),
  ok: true,
})

/**
 * The page's Widgets for these settings, drawn as `App` draws them (the clock is switched off:
 * only the Weather is under test), or nothing before the settings have loaded.
 */
function Probe({ settings }: { settings: WeatherSettings | null }) {
  const page: Settings | null = settings && {
    ...DEFAULT_SETTINGS,
    clock: { ...DEFAULT_SETTINGS.clock, enabled: false },
    weather: settings,
  }
  return <main>{page && <Slots layout={deriveLayout(page)} page={pageValues(page)} />}</main>
}

/** The temperature on the page, or 'none' when the Weather draws nothing. */
const shown = () =>
  document.querySelector('.weather__temperature')?.textContent?.replace('°', '') ?? 'none'

/** The panel the box draws instead of the Weather when it has nothing to show, if it does. */
const statePanel = () => document.querySelector('.widget-state')

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('the Weather definition', () => {
  it('is stored as "weather" and called Weather', () => {
    expect(weatherDefinition.type).toBe('weather')
    expect(weatherDefinition.name).toBe('Weather')
  })

  describe('summary', () => {
    const options = defaultOptions(weatherDefinition)
    const summary = (changes: Partial<typeof options>) =>
      weatherDefinition.summary?.({ ...options, ...changes })

    it("is the place's name", () => {
      expect(summary({ followDevice: false, place: PLACE })).toBe('Victoria')
    })

    it('is "Current location" while following the device, whatever place is stored', () => {
      expect(summary({ followDevice: true, place: null })).toBe('Current location')
      expect(summary({ followDevice: true, place: PLACE })).toBe('Current location')
    })

    it('is nothing when there is no place', () => {
      expect(summary({ followDevice: false, place: null })).toBeUndefined()
    })
  })

  it('starts a new Weather with Automatic units', () => {
    const { fields, followDevice, place } = DEFAULT_SETTINGS.weather
    expect(defaultOptions(weatherDefinition)).toEqual({
      fields,
      followDevice,
      place,
      unit: 'automatic',
    })
  })

  it("keeps 12/24-hour time as the page-wide value, never in the Weather's own options", () => {
    expect(readOptions(weatherDefinition, { hour12: true })).not.toHaveProperty('hour12')
    expect(weatherDefinition.options.find((option) => option.id === 'hour12')).toMatchObject({
      control: 'switch',
      shared: 'hour12',
    })
  })

  it('keeps the place and whether to follow the device as one option, stored under two keys', () => {
    const options = { fields: ONLY_LOCATION, followDevice: true, place: PLACE, unit: 'celsius' }
    expect(readOptions(weatherDefinition, options)).toEqual(options)
    expect(weatherDefinition.options.find((option) => option.id === 'place')).toMatchObject({
      control: 'place',
    })
  })

  it('offers automatic and manual temperature units', () => {
    expect(weatherDefinition.options.find((option) => option.id === 'unit')).toMatchObject({
      choices: [
        { label: 'Automatic', value: 'automatic' },
        { label: 'Celsius', value: 'celsius' },
        { label: 'Fahrenheit', value: 'fahrenheit' },
      ],
      control: 'choice',
    })
    const bad = readOptions(weatherDefinition, { unit: 'kelvin' })
    expect(bad).toEqual(defaultOptions(weatherDefinition))
  })

  it('offers the lines as an ordered list holding every field once', () => {
    const fields = weatherDefinition.options.find((option) => option.id === 'fields')
    expect(fields).toMatchObject({ control: 'orderedList' })
    expect(fields && 'items' in fields && fields.items).toEqual([
      { id: 'location', label: 'Location' },
      { id: 'condition', label: 'Conditions' },
      { id: 'feelsLike', label: 'Feels like' },
      { id: 'highLow', label: 'High and low' },
      { id: 'sun', label: 'Sunrise and sunset' },
    ])
    const missing = ONLY_LOCATION.slice(1)
    expect(readOptions(weatherDefinition, { fields: missing })).toEqual(
      defaultOptions(weatherDefinition),
    )
  })

  it('marks "24-hour time" as the opposite of the hour12 it shows, so a form inverts it', () => {
    expect(weatherDefinition.options.find((option) => option.id === 'hour12')).toMatchObject({
      invert: true,
    })
  })

  it('credits Open-Meteo at the foot of its options', () => {
    expect(weatherDefinition.credit).toEqual({
      href: 'https://open-meteo.com/',
      text: 'Weather data by Open-Meteo.com',
    })
  })

  it("words its options as the settings panel does, in the panel's order", () => {
    expect(weatherDefinition.options.map(({ id, label }) => [id, label])).toEqual([
      ['place', 'Place'],
      ['unit', 'Units'],
      ['fields', 'Show'],
      ['hour12', '24-hour time'],
    ])
  })

  it("needs, in order, the location agreement, a place and, when it follows the device, the device's location", () => {
    expect(weatherDefinition.needs?.map(({ id }) => id)).toEqual([
      'locationConsent',
      'place',
      'deviceLocation',
    ])
  })

  it('keeps the place option, which sends what is typed in it, behind the location agreement', () => {
    expect(weatherDefinition.options.find((option) => option.id === 'place')?.needs).toEqual([
      'locationConsent',
    ])
    expect(weatherDefinition.options.filter((option) => option.needs).map(({ id }) => id)).toEqual([
      'place',
    ])
  })

  it('has a place when one is picked or the device is followed, and not otherwise', () => {
    const place = weatherDefinition.needs?.find(({ id }) => id === 'place')
    const options = defaultOptions(weatherDefinition)
    expect(place?.met({ ...options, followDevice: false, place: null })).toBe(false)
    expect(place?.met({ ...options, followDevice: false, place: PLACE })).toBe(true)
    expect(place?.met({ ...options, followDevice: true, place: null })).toBe(true)
  })

  it('asks for a place with the words "Choose a place", by opening the options at the place', () => {
    const place = weatherDefinition.needs?.find(({ id }) => id === 'place')
    expect(place?.label).toBe('Choose a place')
    expect(place?.action).toEqual({ kind: 'option', option: 'place' })
    // The option it opens at is one the Weather has.
    expect(weatherDefinition.options.some(({ id }) => id === 'place')).toBe(true)
  })

  it('asks for the location agreement with the words "Allow sending your place", by asking the browser', () => {
    const consent = weatherDefinition.needs?.find(({ id }) => id === 'locationConsent')
    expect(consent?.label).toBe('Allow sending your place')
    expect(consent?.action?.kind).toBe('ask')
  })

  it('asks for the device\'s location with the words "Allow location", by asking the browser', () => {
    const location = weatherDefinition.needs?.find(({ id }) => id === 'deviceLocation')
    expect(location?.label).toBe('Allow location')
    expect(location?.action?.kind).toBe('ask')
  })

  it('has the location agreement at once on browsers that do not ask for it', () => {
    const consent = weatherDefinition.needs?.find(({ id }) => id === 'locationConsent')
    expect(consent?.met(defaultOptions(weatherDefinition))).toBe(true)
  })
})

describe('the Weather on the page', () => {
  it('names its box for the Weather and its place, and leaves the Weather inside as it was', async () => {
    await weatherSource.cache.set(cacheKey(PLACE, ON.unit), {
      data: READING,
      fetchedAt: Date.now(),
    })

    const { container } = render(<Probe settings={ON} />)

    const named = await screen.findByRole('group', { name: 'Weather, Victoria' })
    expect(named).toBe(container.querySelector('.widget-box'))
    // The Weather's own region keeps its label (the page's other tests find it by it).
    expect(await within(named).findByRole('region', { name: 'Weather' })).toBeTruthy()
  })

  it('draws the Weather alone in its box, in the top right Slot', async () => {
    await weatherSource.cache.set(cacheKey(PLACE, ON.unit), {
      data: READING,
      fetchedAt: Date.now(),
    })

    const { container } = render(<Probe settings={ON} />)

    await waitFor(() => expect(shown()).toBe('5'))
    const boxes = container.querySelectorAll<HTMLElement>('.widget-box')
    expect(boxes).toHaveLength(1)
    expect(boxes[0]?.dataset.slot).toBe('top-right')
    expect(boxes[0]?.children).toHaveLength(1)
    expect(screen.getByRole('region', { name: 'Weather' })).toBe(boxes[0]?.firstElementChild)
  })

  it('reads the sun times in the page’s 12/24-hour time', async () => {
    await weatherSource.cache.set(cacheKey(PLACE, ON.unit), {
      data: READING,
      fetchedAt: Date.now(),
    })
    const options = {
      fields: [{ id: 'sun', shown: true }, ...ONLY_LOCATION.filter(({ id }) => id !== 'sun')],
      followDevice: false,
      place: PLACE,
      unit: ON.unit,
    }

    const twentyFour = render(
      <WidgetBox
        definition={weatherDefinition}
        options={options}
        page={{ hour12: false }}
        slot="middle-centre"
      />,
    )
    await waitFor(() => expect(shown()).toBe('5'))
    expect(screen.getByLabelText('Sunrise').textContent).toBe('07:13')
    act(() => twentyFour.unmount())

    render(
      <WidgetBox
        definition={weatherDefinition}
        options={options}
        page={{ hour12: true }}
        slot="middle-centre"
      />,
    )
    await waitFor(() => expect(shown()).toBe('5'))
    expect(screen.getByLabelText('Sunrise').textContent).toBe('7:13')
  })
})

describe('the Weather', () => {
  it('fetches nothing while switched off, without a place, or before settings load', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)

    render(<Probe settings={null} />)
    render(<Probe settings={{ ...ON, enabled: false }} />)
    render(<Probe settings={{ ...ON, place: null }} />)
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(fetch).not.toHaveBeenCalled()
    expect(shown()).toBe('none')
  })

  it('is listed with no place, but draws nothing and fetches nothing', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      weather: { ...ON, place: null },
    }
    expect(
      deriveLayout(settings).widgets.map((widget) => widget.kind === 'known' && widget.placed.type),
    ).toContain('weather')

    const { container } = render(<Probe settings={{ ...ON, place: null }} />)
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(container.querySelector('.weather')).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('fetches and caches the weather when nothing is cached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(forecast(12)))

    render(<Probe settings={ON} />)

    await waitFor(() => expect(shown()).toBe('12'))
    expect(await weatherSource.cache.get(cacheKey(PLACE, ON.unit))).toMatchObject({
      data: { temperature: 12 },
    })
  })

  it('serves a fresh cache without asking again', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    await weatherSource.cache.set(cacheKey(PLACE, ON.unit), {
      data: READING,
      fetchedAt: Date.now(),
    })

    render(<Probe settings={ON} />)

    await waitFor(() => expect(shown()).toBe('5'))
    expect(fetch).not.toHaveBeenCalled()
  })

  it('shows a stale cache, then the refreshed reading', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(forecast(12)))
    await weatherSource.cache.set(cacheKey(PLACE, ON.unit), {
      data: READING,
      fetchedAt: Date.now() - MAX_AGE_MS - 1,
    })

    render(<Probe settings={ON} />)

    await waitFor(() => expect(shown()).toBe('5'))
    await waitFor(() => expect(shown()).toBe('12'))
  })

  it('keeps a stale reading when the refresh fails', async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', fetch)
    await weatherSource.cache.set(cacheKey(PLACE, ON.unit), {
      data: READING,
      fetchedAt: Date.now() - MAX_AGE_MS - 1,
    })

    render(<Probe settings={ON} />)

    await waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(shown()).toBe('5')
  })

  it('drops a reading too old to be the weather now when the refresh fails', async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', fetch)
    await weatherSource.cache.set(cacheKey(PLACE, ON.unit), {
      data: READING,
      fetchedAt: Date.now() - MAX_STALE_MS - 1,
    })

    render(<Probe settings={ON} />)

    await waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(shown()).toBe('none')
  })

  it("says it can't reach the forecast when the fetch fails and nothing recent is cached", async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))

    render(<Probe settings={ON} />)

    await waitFor(() => expect(statePanel()?.getAttribute('data-state')).toBe('failed'))
    expect(statePanel()?.textContent).toBe("WeatherCan't reach the forecast")
    expect(shown()).toBe('none')
  })

  it('says it is loading, after a moment, while the forecast is being fetched', async () => {
    // A fetch that never ends stays in the loader's list of requests under way for its key, for
    // as long as the module lives: a place of its own keeps it from holding up the other tests.
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => undefined)),
    )
    const elsewhere = { latitude: 1.5, longitude: 2.5, name: 'Elsewhere' }

    render(<Probe settings={{ ...ON, place: elsewhere }} />)
    expect(statePanel()).toBeNull()

    await waitFor(() => expect(statePanel()?.getAttribute('data-state')).toBe('loading'))
    expect(statePanel()?.textContent).toBe('WeatherLoading')
  })

  it('says nothing while a cached reading is shown, even when the refresh fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    await weatherSource.cache.set(cacheKey(PLACE, ON.unit), {
      data: READING,
      fetchedAt: Date.now() - MAX_AGE_MS - 1,
    })

    render(<Probe settings={ON} />)

    await waitFor(() => expect(shown()).toBe('5'))
    expect(statePanel()).toBeNull()
  })

  it('waits until the tab is looked at before asking', async () => {
    const fetch = vi.fn().mockResolvedValue(forecast(12))
    vi.stubGlobal('fetch', fetch)
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)

    render(<Probe settings={ON} />)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(fetch).not.toHaveBeenCalled()

    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))

    await waitFor(() => expect(shown()).toBe('12'))
    hidden.mockRestore()
  })

  it('shows nothing, cached or fetched, when the manifest switches the weather off', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    await manifestCache.setValue({
      data: { ...makeManifest([makePhoto('a')]), weather: { enabled: false } },
      etag: null,
      fetchedAt: Date.now(),
      shape: MANIFEST_CACHE_SHAPE,
    })
    await weatherSource.cache.set(cacheKey(PLACE, ON.unit), {
      data: READING,
      fetchedAt: Date.now() - MAX_AGE_MS - 1,
    })

    render(<Probe settings={ON} />)
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(shown()).toBe('none')
    expect(fetch).not.toHaveBeenCalled()
    // Not a blank box: it says it is switched off, in the same place.
    expect(statePanel()?.getAttribute('data-state')).toBe('off')
    expect(statePanel()?.textContent).toBe('WeatherSwitched off for now')
  })

  it('ignores a cache for another place or unit', async () => {
    const fetch = vi.fn().mockResolvedValue(forecast(54))
    vi.stubGlobal('fetch', fetch)
    await weatherSource.cache.set(cacheKey(PLACE, 'celsius'), {
      data: READING,
      fetchedAt: Date.now(),
    })

    render(<Probe settings={{ ...ON, unit: 'fahrenheit' }} />)

    await waitFor(() => expect(shown()).toBe('54'))
    // The request is in the unit the settings ask for, not just a different cache key.
    expect(fetch).toHaveBeenCalledTimes(1)
    const url = new URL(fetch.mock.calls[0]![0] as string)
    expect(url.searchParams.get('temperature_unit')).toBe('fahrenheit')
    expect(url.searchParams.get('latitude')).toBe(String(PLACE.latitude))
  })

  describe('with two Weathers on the page', () => {
    const options = (place: typeof PLACE) => ({
      fields: ONLY_LOCATION,
      followDevice: false,
      place,
      unit: ON.unit,
    })
    const page = { hour12: false }
    const OTHER = { latitude: 49.28, longitude: -123.12, name: 'Vancouver' }

    it('makes one request for two Weathers of one place, and both show it', async () => {
      const fetch = vi.fn().mockResolvedValue(forecast(12))
      vi.stubGlobal('fetch', fetch)

      render(
        <>
          <WidgetBox
            definition={weatherDefinition}
            options={options(PLACE)}
            page={page}
            slot="middle-centre"
          />
          <WidgetBox
            definition={weatherDefinition}
            options={options(PLACE)}
            page={page}
            slot="middle-centre"
          />
        </>,
      )

      await waitFor(() => expect(document.querySelectorAll('.weather')).toHaveLength(2))
      expect(
        [...document.querySelectorAll('.weather__temperature')].map((t) => t.textContent),
      ).toEqual(['12°', '12°'])
      expect(fetch).toHaveBeenCalledTimes(1)
    })

    it('keeps a reading for each of two places, not one replacing the other', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn((url: string) => Promise.resolve(forecast(url.includes('latitude=49.28') ? 15 : 12))),
      )

      render(
        <>
          <WidgetBox
            definition={weatherDefinition}
            options={options(PLACE)}
            page={page}
            slot="middle-centre"
          />
          <WidgetBox
            definition={weatherDefinition}
            options={options(OTHER)}
            page={page}
            slot="middle-centre"
          />
        </>,
      )

      await waitFor(() =>
        expect(
          [...document.querySelectorAll('.weather__temperature')].map((t) => t.textContent),
        ).toEqual(['12°', '15°']),
      )
      expect(await weatherSource.cache.keys()).toEqual([
        cacheKey(PLACE, ON.unit),
        cacheKey(OTHER, ON.unit),
      ])
    })
  })

  it('does not ask the device, or for a name, when a picked place is shown', async () => {
    const getCurrentPosition = vi.fn((done: (position: unknown) => void) =>
      done({ coords: { latitude: 49.28, longitude: -123.12 } }),
    )
    vi.stubGlobal('navigator', {
      geolocation: { getCurrentPosition },
      language: 'en-CA',
      permissions: { query: () => Promise.resolve({ state: 'granted' }) },
    })
    const fetch = vi.fn((url: string) =>
      url.includes('reverse-geocode')
        ? Promise.resolve({ json: () => Promise.resolve({ city: 'Vancouver' }), ok: true })
        : Promise.resolve(forecast(12)),
    )
    vi.stubGlobal('fetch', fetch)

    render(<Probe settings={ON} />)

    await waitFor(() => expect(shown()).toBe('12'))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(getCurrentPosition).not.toHaveBeenCalled()
    expect(fetch.mock.calls.filter(([url]) => url.includes('reverse-geocode'))).toEqual([])
    expect(await devicePosition.getValue()).toBeNull()
  })

  describe('following the device', () => {
    const FOLLOW: WeatherSettings = { ...ON, followDevice: true, place: null }
    const HERE = { latitude: 48.43, longitude: -123.37 }
    const AWAY = { latitude: 49.28, longitude: -123.12 }

    /** The browser's answers: whether location is allowed, and where the device is. */
    const device = (state: 'granted' | 'prompt', coords = HERE) => {
      const getCurrentPosition = vi.fn((done: (position: unknown) => void) => done({ coords }))
      vi.stubGlobal('navigator', {
        geolocation: { getCurrentPosition },
        language: 'en-CA',
        permissions: { query: () => Promise.resolve({ state }) },
      })
      return getCurrentPosition
    }

    /** Answers the forecast with a temperature, and the name lookup with a town (or a failure). */
    const answering = (temperature: number, city: string | null) => {
      const fetch = vi.fn((url: string) =>
        url.includes('reverse-geocode')
          ? Promise.resolve({ json: () => Promise.resolve({ city }), ok: city !== null })
          : Promise.resolve(forecast(temperature)),
      )
      vi.stubGlobal('fetch', fetch)
      return fetch
    }

    const requests = (fetch: ReturnType<typeof answering>, to: string) =>
      fetch.mock.calls
        .map(([url]) => new URL(url))
        .filter((url) => url.href.includes(to))
        .map(({ searchParams }) => ({
          latitude: Number(searchParams.get('latitude')),
          longitude: Number(searchParams.get('longitude')),
        }))

    const cached = (position: typeof HERE) =>
      weatherSource.cache.set(cacheKey({ name: '', ...position }, ON.unit), {
        data: READING,
        fetchedAt: Date.now(),
      })

    /** The place the Weather says it is for: the location line is the only one shown. */
    const place = () => document.querySelector('.weather__details')?.textContent

    it('fetches the weather for where the device is, names it and remembers both', async () => {
      device('granted')
      const fetch = answering(12, 'Victoria')

      render(<Probe settings={FOLLOW} />)

      await waitFor(() => expect(shown()).toBe('12'))
      expect(place()).toBe('Victoria')
      expect(requests(fetch, 'forecast')).toEqual([HERE])
      expect(requests(fetch, 'reverse-geocode')).toEqual([HERE])
      expect(await devicePosition.getValue()).toEqual({
        ...HERE,
        countryCode: null,
        name: 'Victoria',
      })
    })

    it('uses the device country for Automatic requests and the cached reading kept in use', async () => {
      const position = { countryCode: 'US', latitude: 47.61, longitude: -122.33, name: 'Seattle' }
      device('granted', position)
      await devicePosition.setValue(position)
      const fetch = answering(54, 'Seattle')
      const layout = checkLayout({
        v: 2,
        widgets: [
          {
            id: 'weather0',
            options: {
              ...defaultOptions(weatherDefinition),
              followDevice: true,
              place: { ...PLACE, countryCode: 'CA' },
              unit: 'automatic',
            },
            slot: 'top-right',
            type: 'weather',
          },
        ],
      })

      render(<Slots layout={layout} page={pageValues(DEFAULT_SETTINGS)} />)

      await waitFor(() => expect(shown()).toBe('54'))
      expect(fetch).toHaveBeenCalledTimes(1)
      const request = new URL(fetch.mock.calls[0]![0])
      expect(request.searchParams.get('temperature_unit')).toBe('fahrenheit')
      expect(request.searchParams.get('latitude')).toBe('47.61')
      expect(request.searchParams.get('longitude')).toBe('-122.33')
      const key = cacheKey(position, 'fahrenheit')
      await waitFor(async () => expect(await weatherSource.cache.keys()).toEqual([key]))
      expect(weatherReadingsInUse(layout, position)).toContain(key)
      expect((await weatherSource.cache.get(key))?.data.temperature).toBe(54)
    })

    it('moves to the new place when the device has moved since the last tab', async () => {
      device('granted', AWAY)
      const fetch = answering(15, 'Vancouver')
      await devicePosition.setValue({ ...HERE, countryCode: null, name: 'Victoria' })
      await cached(HERE)

      render(<Probe settings={FOLLOW} />)

      await waitFor(() => expect(shown()).toBe('15'))
      expect(place()).toBe('Vancouver')
      expect(requests(fetch, 'forecast')).toEqual([AWAY])
      expect(await devicePosition.getValue()).toEqual({
        ...AWAY,
        countryCode: null,
        name: 'Vancouver',
      })
    })

    it('stays put for a position close to the last one, asking for nothing', async () => {
      device('granted', { latitude: 48.45, longitude: -123.36 })
      const fetch = answering(12, 'Saanich')
      await devicePosition.setValue({ ...HERE, countryCode: null, name: 'Victoria' })
      await cached(HERE)

      render(<Probe settings={FOLLOW} />)

      await waitFor(() => expect(shown()).toBe('5'))
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(fetch).not.toHaveBeenCalled()
      expect(place()).toBe('Victoria')
    })

    it('says "Current location" when the name can’t be had, and tries again next time', async () => {
      device('granted')
      answering(12, null)

      const first = render(<Probe settings={FOLLOW} />)
      await waitFor(() => expect(shown()).toBe('12'))
      expect(place()).toBe('Current location')
      act(() => first.unmount())

      const fetch = answering(12, 'Victoria')
      render(<Probe settings={FOLLOW} />)

      await waitFor(() => expect(place()).toBe('Victoria'))
      // The forecast was already cached for here; only the name was missing.
      expect(requests(fetch, 'forecast')).toEqual([])
    })

    it('moves when settings pick the position again while the tab is open', async () => {
      device('granted')
      answering(15, 'Vancouver')
      await devicePosition.setValue({ ...HERE, countryCode: null, name: 'Victoria' })
      await cached(HERE)

      render(<Probe settings={FOLLOW} />)
      await waitFor(() => expect(shown()).toBe('5'))
      await devicePosition.setValue({ ...AWAY, countryCode: null, name: 'Vancouver' })

      await waitFor(() => expect(shown()).toBe('15'))
      expect(place()).toBe('Vancouver')
    })

    it('never asks for the position where that would show a prompt', async () => {
      const getCurrentPosition = device('prompt')
      const fetch = answering(12, 'Victoria')

      render(<Probe settings={FOLLOW} />)
      await new Promise((resolve) => setTimeout(resolve, 20))

      expect(getCurrentPosition).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalled()
      expect(shown()).toBe('none')
    })
  })
})

describe('the Weather on Firefox', () => {
  /** Whether the user has agreed to send a place from this device. */
  const agreement = (agreed: boolean) => {
    vi.stubEnv('BROWSER', 'firefox')
    return vi.spyOn(browser.permissions, 'contains').mockResolvedValue(agreed as never)
  }

  it('fetches nothing until the user has agreed', async () => {
    const fetch = vi.fn().mockResolvedValue(forecast(12))
    vi.stubGlobal('fetch', fetch)
    const contains = agreement(false)

    render(<Probe settings={ON} />)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })

    expect(contains).toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(shown()).toBe('none')
  })

  it('draws nothing and fetches nothing while the agreement is still being looked up', async () => {
    const fetch = vi.fn().mockResolvedValue(forecast(12))
    vi.stubGlobal('fetch', fetch)
    vi.stubEnv('BROWSER', 'firefox')
    let answer!: (agreed: boolean) => void
    vi.spyOn(browser.permissions, 'contains').mockReturnValue(
      new Promise<boolean>((resolve) => (answer = resolve)) as never,
    )

    render(<Probe settings={ON} />)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(fetch).not.toHaveBeenCalled()
    expect(shown()).toBe('none')

    await act(async () => {
      answer(true)
    })

    await waitFor(() => expect(shown()).toBe('12'))
  })

  it('fetches and draws the weather once the user has agreed', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(forecast(12)))
    agreement(true)

    render(<Probe settings={ON} />)

    await waitFor(() => expect(shown()).toBe('12'))
  })

  it('does not fetch a synced place if consent is withdrawn after the Need is met', async () => {
    vi.stubEnv('BROWSER', 'firefox')
    await weatherReadings.setValue({})
    const contains = vi
      .spyOn(browser.permissions, 'contains')
      .mockResolvedValueOnce(true as never)
      .mockResolvedValueOnce(false as never)
    const fetch = vi.fn().mockResolvedValue(forecast(12))
    vi.stubGlobal('fetch', fetch)

    render(<Probe settings={ON} />)
    await waitFor(() => expect(contains).toHaveBeenCalledTimes(2))

    expect(fetch).not.toHaveBeenCalled()
    expect(shown()).toBe('none')
  })

  it('asks the device nothing and looks up no name before the user has agreed, even when following it', async () => {
    const getCurrentPosition = vi.fn()
    vi.stubGlobal('navigator', {
      geolocation: { getCurrentPosition },
      language: 'en-CA',
      permissions: { query: () => Promise.resolve({ state: 'granted' }) },
    })
    const fetch = vi.fn().mockResolvedValue(forecast(12))
    vi.stubGlobal('fetch', fetch)
    agreement(false)

    render(<Probe settings={{ ...ON, followDevice: true, place: null }} />)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })

    expect(getCurrentPosition).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('stops device updates before reverse-geocoding when consent is withdrawn', async () => {
    vi.stubEnv('BROWSER', 'firefox')
    await devicePosition.removeValue()
    await weatherReadings.setValue({})
    expect(await devicePosition.getValue()).toBeNull()
    let consented = true
    const contains = vi
      .spyOn(browser.permissions, 'contains')
      .mockImplementation((() => Promise.resolve(consented)) as never)
    const getCurrentPosition = vi.fn((done: (position: unknown) => void) => {
      consented = false
      done({ coords: { latitude: 48.43, longitude: -123.37 } })
    })
    vi.stubGlobal('navigator', {
      geolocation: { getCurrentPosition },
      language: 'en-CA',
      permissions: { query: () => Promise.resolve({ state: 'granted' }) },
    })
    const fetch = vi.fn().mockResolvedValue(forecast(12))
    vi.stubGlobal('fetch', fetch)

    render(<Probe settings={{ ...ON, followDevice: true, place: null }} />)
    await waitFor(() => expect(getCurrentPosition).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(contains).toHaveBeenCalledTimes(3))
    expect(fetch).not.toHaveBeenCalled()
  })

  describe('when its options are edited', () => {
    const REORDERED: WeatherSettings['fields'] = [
      { id: 'location', shown: true },
      { id: 'feelsLike', shown: false },
      { id: 'condition', shown: false },
      { id: 'sun', shown: false },
      { id: 'highLow', shown: false },
    ]
    const HERE = { latitude: 48.43, longitude: -123.37 }

    /** Lets a few ticks pass, checking the Weather is drawn after each. */
    const stayDrawn = async (temperature: string) => {
      for (let tick = 0; tick < 10; tick++) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0))
        })
        expect(shown()).toBe(temperature)
      }
    }

    it('keeps the Weather drawn throughout when the lines are reordered', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(forecast(12)))
      agreement(true)
      const view = render(<Probe settings={ON} />)
      await waitFor(() => expect(shown()).toBe('12'))

      view.rerender(<Probe settings={{ ...ON, fields: REORDERED }} />)

      expect(shown()).toBe('12')
      await stayDrawn('12')
    })

    it('asks the device no extra time when the lines are reordered while following it', async () => {
      const getCurrentPosition = vi.fn((done: (position: unknown) => void) =>
        done({ coords: HERE }),
      )
      vi.stubGlobal('navigator', {
        geolocation: { getCurrentPosition },
        language: 'en-CA',
        permissions: { query: () => Promise.resolve({ state: 'granted' }) },
      })
      const fetch = vi.fn((url: string) =>
        url.includes('reverse-geocode')
          ? Promise.resolve({ json: () => Promise.resolve({ city: 'Victoria' }), ok: true })
          : Promise.resolve(forecast(12)),
      )
      vi.stubGlobal('fetch', fetch)
      agreement(true)
      const follow: WeatherSettings = { ...ON, followDevice: true, place: null }
      const view = render(<Probe settings={follow} />)
      await waitFor(() => expect(shown()).toBe('12'))
      const asked = getCurrentPosition.mock.calls.length
      const requested = fetch.mock.calls.length

      view.rerender(<Probe settings={{ ...follow, fields: REORDERED }} />)

      expect(shown()).toBe('12')
      await stayDrawn('12')
      expect(getCurrentPosition).toHaveBeenCalledTimes(asked)
      expect(fetch).toHaveBeenCalledTimes(requested)
    })
  })
})
