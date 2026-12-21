import { describe, expect, it } from 'vitest'

import { nearestSize } from './definition'

describe('nearestSize', () => {
  const sizes = {
    L: { h: 3, w: 4 },
    M: { h: 2, w: 4 },
    S: { h: 2, w: 2 },
  }

  it('chooses the declared size closest in area', () => {
    expect(nearestSize(sizes, { h: 2, w: 5 })).toBe('M')
  })

  it('chooses the smaller declared size when areas tie', () => {
    expect(nearestSize(sizes, { h: 2, w: 3 })).toBe('S')
  })
})
