import { describe, expect, it } from 'vitest'

import { smallestSize } from '@/widgetSystem/definition'
import { defaultOptions, readOptions } from '@/widgetSystem/options'

import { dateDefinition } from './definition'

describe('Date definition', () => {
  it('declares the three centred sizes', () => {
    expect(dateDefinition.sizes).toEqual({
      L: { h: 4, w: 4 },
      M: { h: 2, w: 4 },
      S: { h: 2, w: 2 },
    })
  })

  it('starts within its smallest and largest sizes and exposes all five options', () => {
    const options = defaultOptions(dateDefinition)
    const { h, w } = dateDefinition.sizes.M
    const smallest = smallestSize(dateDefinition.sizes, options)
    expect(w).toBeGreaterThanOrEqual(smallest.w)
    expect(h).toBeGreaterThanOrEqual(smallest.h)
    expect(w).toBeLessThanOrEqual(dateDefinition.sizes.L.w)
    expect(h).toBeLessThanOrEqual(dateDefinition.sizes.L.h)
    expect(dateDefinition.options.map(({ id }) => id)).toEqual([
      'format',
      'showYear',
      'monthGrid',
      'weekStartsOn',
      'weekNumbers',
    ])
  })

  it('draws defaults for invalid stored options without changing the stored bytes', () => {
    const stored = { format: 'unexpected', retained: { v: 2 }, showYear: 'yes' }
    const before = JSON.stringify(stored)
    expect(readOptions(dateDefinition, stored)).toMatchObject({
      format: 'short',
      monthGrid: true,
      retained: { v: 2 },
      showYear: false,
      weekNumbers: false,
    })
    expect(JSON.stringify(stored)).toBe(before)
  })
})
