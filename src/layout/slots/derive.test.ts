import { describe, expect, it } from 'vitest'

import { DEFAULT_SETTINGS } from '@/settings/schema'

import { deriveLayout, storedLayout } from './index'

const settings = (
  clock: boolean,
  weather: boolean,
  unit: 'celsius' | 'fahrenheit' = DEFAULT_SETTINGS.weather.unit,
) => ({
  clock: { enabled: clock, hour12: true, showDate: true, showSeconds: false },
  weather: {
    enabled: weather,
    fields: [
      { id: 'highLow', shown: true },
      { id: 'location', shown: false },
      { id: 'sun', shown: false },
      { id: 'condition', shown: false },
      { id: 'feelsLike', shown: false },
    ],
    followDevice: false,
    place: null,
    unit,
  },
})

describe('deriveLayout', () => {
  it.each([
    [false, false, [], ['clock', 'weather']],
    [true, false, [['clock000', 'middle-centre']], ['weather']],
    [false, true, [['weather0', 'top-right']], ['clock']],
    [
      true,
      true,
      [
        ['clock000', 'middle-centre'],
        ['weather0', 'top-right'],
      ],
      [],
    ],
  ])('derives clock=%s weather=%s', (clock, weather, expected, waiting) => {
    const stored = storedLayout(deriveLayout(settings(clock, weather) as never))
    expect(stored.widgets.map(({ id, slot }) => [id, slot])).toEqual(expected)
    expect(Object.keys(stored.waiting ?? {}).sort()).toEqual(waiting)
    expect(stored.widgets.every((widget) => !('size' in widget))).toBe(true)
    if (clock) {
      expect(stored.widgets.find(({ id }) => id === 'clock000')?.options).toEqual({
        showDate: true,
        showSeconds: false,
      })
    } else {
      expect(stored.waiting?.clock).toEqual({ showDate: true, showSeconds: false })
    }
    if (weather) {
      expect(stored.widgets.find(({ id }) => id === 'weather0')?.options).toMatchObject({
        followDevice: false,
        place: null,
        unit: weather ? DEFAULT_SETTINGS.weather.unit : 'automatic',
      })
    } else {
      expect(stored.waiting?.weather).toMatchObject({
        followDevice: false,
        place: null,
        unit: 'automatic',
      })
    }
  })

  it('keeps an off Weather’s non-default unit as a manual choice', () => {
    const otherUnit = DEFAULT_SETTINGS.weather.unit === 'celsius' ? 'fahrenheit' : 'celsius'
    const stored = storedLayout(deriveLayout(settings(false, false, otherUnit) as never))

    expect(stored.waiting?.weather).toMatchObject({ unit: otherUnit })
  })
})
