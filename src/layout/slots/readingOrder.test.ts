import { describe, expect, it } from 'vitest'

import { checkLayout } from './index'
import { nextInReadingOrder, readingOrder } from './readingOrder'
import type { Slot } from './types'

const layoutOf = (...widgets: [id: string, slot: Slot, type?: string][]) =>
  checkLayout({
    v: 2,
    widgets: widgets.map(([id, slot, type = 'clock']) => ({ id, options: {}, slot, type })),
  })
const ids = (layout: ReturnType<typeof layoutOf>) =>
  readingOrder(layout).map(({ placed }) => placed.id)

describe('readingOrder', () => {
  it('goes Slot by Slot, and up a bottom stack from the edge backwards', () => {
    expect(
      ids(
        layoutOf(
          ['low', 'bottom-left'],
          ['high', 'bottom-left'],
          ['second', 'top-right'],
          ['third', 'top-right'],
          ['first', 'top-left'],
        ),
      ),
    ).toEqual(['first', 'second', 'third', 'high', 'low'])
  })

  it('reads a row of Quick dials from the left at the bottom too, in its place in the stack', () => {
    const layout = layoutOf(
      ['edge', 'bottom-centre'],
      ['a', 'bottom-centre', 'quick-dial'],
      ['b', 'bottom-centre', 'quick-dial'],
      ['over', 'bottom-centre'],
      ['c', 'bottom-centre', 'quick-dial'],
    )
    expect(ids(layout)).toEqual(['c', 'over', 'a', 'b', 'edge'])
    expect(nextInReadingOrder(layout, 'a')).toBe('b')
  })

  it('reads them as a column at the sides', () => {
    expect(
      ids(layoutOf(['a', 'bottom-left', 'quick-dial'], ['b', 'bottom-left', 'quick-dial'])),
    ).toEqual(['b', 'a'])
  })
})
