import { afterEach, describe, expect, it, vi } from 'vitest'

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

afterEach(() => {
  vi.unstubAllGlobals()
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
        unit: DEFAULT_SETTINGS.weather.unit,
      })
    } else {
      expect(stored.waiting?.weather).toMatchObject({
        followDevice: false,
        place: null,
        unit: 'automatic',
      })
    }
  })

  it.each(['celsius', 'fahrenheit'] as const)(
    'derives the same automatic waiting options from an off Weather in %s on every device',
    async (unit) => {
      const storedSettings = settings(false, false, unit)
      const layouts = []
      for (const language of ['en-US', 'en-CA']) {
        vi.stubGlobal('navigator', { language })
        vi.resetModules()
        const { deriveLayout } = await import('./derive')
        const stored = storedLayout(deriveLayout(storedSettings as never))

        expect(stored.waiting?.weather).toMatchObject({ unit: 'automatic' })
        layouts.push(stored)
      }
      expect(layouts[0]).toEqual(layouts[1])
    },
  )

  it.each(['celsius', 'fahrenheit'] as const)(
    'keeps an on Weather in manual %s on every device',
    async (unit) => {
      const storedSettings = settings(false, true, unit)
      const layouts = []
      for (const language of ['en-US', 'en-CA']) {
        vi.stubGlobal('navigator', { language })
        vi.resetModules()
        const { deriveLayout } = await import('./derive')
        const stored = storedLayout(deriveLayout(storedSettings as never))

        expect(stored.widgets[0]?.options).toMatchObject({ unit })
        layouts.push(stored)
      }
      expect(layouts[0]).toEqual(layouts[1])
    },
  )
})
