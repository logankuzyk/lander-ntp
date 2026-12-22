import type { Place } from '@/settings/schema'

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

export function unitFromSettings(
  enabled: boolean,
  unit: Exclude<WeatherUnit, 'automatic'>,
  defaultUnit: Exclude<WeatherUnit, 'automatic'>,
): WeatherUnit {
  return enabled || unit !== defaultUnit ? unit : 'automatic'
}
