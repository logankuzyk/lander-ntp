import { describe, expect, it } from 'vitest'

import { weatherDefinition } from './definition'

describe('Weather definition', () => {
  it('declares its three sizes for the Grid', () => {
    expect(weatherDefinition.sizes).toEqual({
      L: { h: 2, w: 4 },
      M: { h: 2, w: 2 },
      S: { h: 1, w: 1 },
    })
  })
})
