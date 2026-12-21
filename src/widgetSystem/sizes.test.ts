import { describe, expect, it } from 'vitest'

import { WIDGETS } from './registry'

describe('the sizes the Widgets declare', () => {
  it.each([
    ['clock', { L: { h: 2, w: 6 }, M: { h: 2, w: 4 }, S: { h: 2, w: 2 } }],
    ['analog-clock', { L: { h: 4, w: 4 }, M: { h: 2, w: 2 }, S: { h: 1, w: 1 } }],
    ['date', { L: { h: 4, w: 4 }, M: { h: 2, w: 4 }, S: { h: 2, w: 2 } }],
    ['weather', { L: { h: 2, w: 4 }, M: { h: 2, w: 2 }, S: { h: 1, w: 1 } }],
    ['bookmarks', { L: { h: 4, w: 4 }, M: { h: 4, w: 2 }, S: { h: 2, w: 2 } }],
  ])('declares exactly S, M and L for %s', (type, sizes) => {
    expect(WIDGETS.find((widget) => widget.type === type)?.sizes).toEqual(sizes)
  })

  it.each(WIDGETS.map((definition) => [definition.type, definition] as const))(
    'keeps every declared size on the Grid for %s',
    (_type, definition) => {
      expect(Object.keys(definition.sizes).sort()).toEqual(['L', 'M', 'S'])
      for (const { h, w } of Object.values(definition.sizes)) {
        expect(w).toBeGreaterThanOrEqual(1)
        expect(h).toBeGreaterThanOrEqual(1)
        expect(w).toBeLessThanOrEqual(12)
        expect(h).toBeLessThanOrEqual(8)
      }
    },
  )
})
