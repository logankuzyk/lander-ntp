import { render } from '@testing-library/preact'
import { h } from 'preact'
import { describe, expect, it, vi } from 'vitest'

import { defaultOptions, readOptions } from '@/widgetSystem/options'

import { analogClockDefinition } from './definition'

describe('the Analog clock definition', () => {
  it('starts at its medium size', () => {
    expect(analogClockDefinition.sizes.M).toEqual({ h: 2, w: 2 })
  })

  it('reads only valid option values, defaulting missing and invalid values', () => {
    expect(readOptions(analogClockDefinition, { face: 'numerals', showDate: true })).toEqual({
      face: 'numerals',
      showDate: true,
      showSeconds: true,
    })
    expect(readOptions(analogClockDefinition, { face: 'roman', showSeconds: 'yes' })).toEqual({
      face: 'minimal',
      showDate: false,
      showSeconds: true,
    })
  })

  it('has no Needs or Source and declares the three centred sizes', () => {
    expect(analogClockDefinition.needs).toBeUndefined()
    expect(analogClockDefinition.source).toBeUndefined()
    expect(analogClockDefinition.sizes).toEqual({
      L: { h: 4, w: 4 },
      M: { h: 2, w: 2 },
      S: { h: 1, w: 1 },
    })
  })

  it('uses the page-wide 12-hour value when labeling the dial', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 8, 11, 21, 5))
    try {
      const { container } = render(
        h(analogClockDefinition.View, {
          cells: { h: 2, w: 2 },
          context: undefined,
          options: defaultOptions(analogClockDefinition),
          page: { hour12: true },
          reading: undefined,
          size: 'M',
          slot: 'middle-centre',
        }),
      )
      expect(container.querySelector('svg')?.getAttribute('aria-label')).toBe('Analog clock, 9:05')
    } finally {
      vi.useRealTimers()
    }
  })
})
