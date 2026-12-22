import type { Place, WeatherSettings } from '@/settings/schema'

export type WeatherUnit = 'automatic' | 'celsius' | 'fahrenheit'

const FAHRENHEIT_REGIONS = [
  'US',
  'AS',
  'BS',
  'BZ',
  'GU',
  'KY',
  'FM',
  'MH',
  'MP',
  'PR',
  'PW',
  'UM',
  'VI',
  'LR',
]

export function localeUsesFahrenheit(): boolean {
  try {
    const region = new Intl.Locale(navigator.language).maximize().region
    return region !== undefined && FAHRENHEIT_REGIONS.includes(region)
  } catch {
    return false
  }
}

export function countryUsesFahrenheit(countryCode: string): boolean {
  return FAHRENHEIT_REGIONS.includes(countryCode.toUpperCase())
}

export function effectiveUnit(
  unit: WeatherUnit,
  place: Pick<Place, 'countryCode'> | null | undefined,
): Exclude<WeatherUnit, 'automatic'> {
  if (unit !== 'automatic') return unit
  if (place?.countryCode) return countryUsesFahrenheit(place.countryCode) ? 'fahrenheit' : 'celsius'
  return localeUsesFahrenheit() ? 'fahrenheit' : 'celsius'
}

/**
 * The unit a 0.2.3 Weather carries over: the one it showed, or automatic if it was off. The stored
 * unit alone can't say whether it was chosen, and asking this device's locale would give each
 * device its own answer for one synced Layout.
 */
export function unitFromSettings({ enabled, unit }: WeatherSettings): WeatherUnit {
  return enabled ? unit : 'automatic'
}
