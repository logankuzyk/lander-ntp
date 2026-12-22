import { h } from 'preact'

import {
  DEFAULT_SETTINGS,
  type Place,
  WEATHER_FIELDS,
  type WeatherField,
  type WeatherSettings,
} from '@/settings/schema'
import { allowLocation, locationConsented } from '@/weather/consent'
import { askForLocation, CURRENT_LOCATION, locationAllowed } from '@/weather/deviceLocation'
import { cacheKey, fetchWeather, type Weather as Reading } from '@/weather/openMeteo'
import { useDevicePosition } from '@/weather/useDevicePosition'
import { weatherSource } from '@/weather/weatherSource'
import type { SourceQuery, WidgetDefinition, WidgetViewProps } from '@/widgetSystem/definition'
import type { Need } from '@/widgetSystem/needs'

import { effectiveUnit, type WeatherUnit } from './units'
import { Weather } from './Weather'

/** What a Weather keeps of its own. The 12/24-hour switch is the page's, not the Weather's. */
export type WeatherOptions = Pick<WeatherSettings, 'fields' | 'followDevice' | 'place'> & {
  unit: WeatherUnit
}

/** The name of the place the reading is for: the one the View draws. */
type PlaceName = string

/** Hands the Weather its options, the reading, the place's name and the page's time format. */
function WeatherView({
  cells,
  context,
  options,
  page,
  reading,
}: WidgetViewProps<WeatherOptions, Reading, PlaceName>) {
  const noSun = reading.sunrise === reading.sunset
  const firstShown = options.fields.find(({ id, shown }) => shown && !(noSun && id === 'sun'))?.id
  const fields =
    cells.w === 1 && cells.h === 1
      ? options.fields.map((field) => ({
          ...field,
          shown: field.shown && field.id === firstShown,
        }))
      : options.fields
  return h(Weather, {
    fields,
    hour12: page.hour12,
    place: context,
    weather: reading,
  })
}

/**
 * Whether a place may be sent anywhere from this device; see weather/consent. Only Firefox
 * has to ask, so everywhere else this is met at once, in the first render. On Firefox the setup
 * button asks for it: `allowLocation` is called first thing in the click, which is what shows
 * Firefox's prompt.
 */
const locationConsent: Need<WeatherOptions> = {
  action: { kind: 'ask', run: allowLocation },
  id: 'locationConsent',
  label: 'Allow sending your place',
  met: () => (import.meta.env.BROWSER === 'firefox' ? locationConsented() : true),
}

/**
 * A place is picked, or the device's own is followed. The setup button opens the options at the
 * place search, where either is done.
 */
const place: Need<WeatherOptions> = {
  action: { kind: 'option', option: 'place' },
  id: 'place',
  label: 'Choose a place',
  met: (options) => options.followDevice || options.place !== null,
}

/**
 * While following the device, the browser lets this page read where it is. Permissions are not
 * synced, so a Weather told to follow the device on another device has not been allowed there:
 * without this it would show the last position stored, or nothing. A picked place does not need
 * it, so that is met at once. The setup button asks the browser for it, from the click.
 */
const deviceLocation: Need<WeatherOptions> = {
  action: { kind: 'ask', run: () => askForLocation() },
  id: 'deviceLocation',
  label: 'Allow location',
  met: ({ followDevice }) => (followDevice ? locationAllowed() : true),
}

/**
 * The forecast for the place to show: the one picked, or, while following the device, where it
 * is. Following starts only once the needs are met, so Firefox's agreement is held back from
 * the device's position and the name lookup as well as from the forecast. Nothing is loaded
 * until there is a place, such as before the device's position is known.
 */
function useWeatherQuery(options: WeatherOptions): SourceQuery<Reading, PlaceName> {
  const { followDevice } = options
  const position = useDevicePosition(followDevice)
  const found: Place | null = followDevice
    ? position && { ...position, name: position.name ?? CURRENT_LOCATION }
    : options.place
  const unit = effectiveUnit(options.unit, found)
  return {
    // Not drawn without a reading, which needs a place; the empty name is never read.
    context: found?.name ?? '',
    query: found && { fetch: () => fetchWeather(found, unit), key: cacheKey(found, unit) },
  }
}

const LABELS: Record<WeatherField, string> = {
  condition: 'Conditions',
  feelsLike: 'Feels like',
  highLow: 'High and low',
  location: 'Location',
  sun: 'Sunrise and sunset',
}

export const weatherDefinition: WidgetDefinition<WeatherOptions, Reading, PlaceName> = {
  credit: { href: 'https://open-meteo.com/', text: 'Weather data by Open-Meteo.com' },
  details: ({ followDevice, place, unit }) => {
    if (!followDevice && !place) return 'No place chosen'
    // Where the device is is not known from the options, and nor is the unit used there.
    const degrees =
      followDevice && unit === 'automatic'
        ? []
        : [effectiveUnit(unit, place) === 'fahrenheit' ? '°F' : '°C']
    return [followDevice ? CURRENT_LOCATION : place?.name, ...degrees].join(', ')
  },
  // Loading and switched off say what the shared words do.
  messages: { failed: "Can't reach the forecast" },
  name: 'Weather',
  needs: [locationConsent, place, deviceLocation],
  // The order and wording are copied from the settings panel (the page-wide switch last).
  // Defaults come from today's settings, so those cannot drift.
  options: [
    {
      control: 'place',
      default: {
        followDevice: DEFAULT_SETTINGS.weather.followDevice,
        place: DEFAULT_SETTINGS.weather.place,
      },
      id: 'place',
      label: 'Place',
      // Searching sends what is typed, and "Current location" the device's position, so neither
      // is allowed before the user has agreed to send a place (on Firefox).
      needs: ['locationConsent'],
    },
    {
      choices: [
        { label: 'Automatic', value: 'automatic' },
        { label: 'Celsius', value: 'celsius' },
        { label: 'Fahrenheit', value: 'fahrenheit' },
      ],
      control: 'choice',
      default: 'automatic',
      id: 'unit',
      label: 'Units',
    },
    {
      control: 'orderedList',
      default: DEFAULT_SETTINGS.weather.fields,
      id: 'fields',
      items: WEATHER_FIELDS.map((id) => ({ id, label: LABELS[id] })),
      label: 'Show',
    },
    // Label and value are opposite: checked means hour12 is false, so a form inverts it.
    { control: 'switch', id: 'hour12', invert: true, label: '24-hour time', shared: 'hour12' },
  ],
  // A single line fits at 1 by 1; the centred larger sizes give up to five lines more room.
  // Even sizes centre the Weather on the Grid, and its type scales to the room those boxes give.
  sizes: { L: { h: 2, w: 4 }, M: { h: 2, w: 2 }, S: { h: 1, w: 1 } },
  source: { source: weatherSource, useQuery: useWeatherQuery },
  // From the options alone, as following the device is: the name of the place it is at is
  // looked up later, and a name that changed when it arrived would be announced again.
  summary: ({ followDevice, place }) => (followDevice ? CURRENT_LOCATION : place?.name),
  type: 'weather',
  View: WeatherView,
}
