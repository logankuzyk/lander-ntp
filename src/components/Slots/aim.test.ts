import { describe, expect, it } from 'vitest'

import { arrange, type ArrangeItem } from '@/layout/arrange'
import { SLOTS } from '@/layout/slots'

import { indexAt, slotAt } from './aim'

const PAGE = { height: 900, width: 1200 }

describe('slotAt', () => {
  it('is the ninth of the page the point is in, in reading order', () => {
    const middles = [150, 450, 750].flatMap((y) => [200, 600, 1000].map((x) => ({ x, y })))
    expect(middles.map((point) => slotAt(point, PAGE))).toEqual([...SLOTS])
  })

  it('changes at exactly a third, and holds a point over the edge to the nearest', () => {
    expect(slotAt({ x: 399, y: 299 }, PAGE)).toBe('top-left')
    expect(slotAt({ x: 400, y: 300 }, PAGE)).toBe('middle-centre')
    expect(slotAt({ x: 1300, y: -5 }, PAGE)).toBe('top-right')
  })
})

describe('indexAt', () => {
  const item = (quickDial = false): ArrangeItem => ({ height: 100, quickDial, width: 100 })
  const drawnIn = (slot: (typeof SLOTS)[number], items: ArrangeItem[]) =>
    arrange({ page: PAGE, stacks: { [slot]: items } }).stacks[slot].items

  it('counts the Widgets whose middle the point is under, in a stack that goes down', () => {
    // The two are at 16 to 116 and 140 to 240.
    const items = drawnIn('top-left', [item(), item()])
    const at = (y: number) => indexAt({ x: 50, y }, 'top-left', items)
    expect([0, 65, 67, 189, 191, 290].map(at)).toEqual([0, 0, 1, 1, 2, 2])
  })

  it('counts from the bottom edge in a bottom Slot', () => {
    // The first is at 784 to 884, the second at 660 to 760.
    const items = drawnIn('bottom-left', [item(), item()])
    const at = (y: number) => indexAt({ x: 50, y }, 'bottom-left', items)
    expect([890, 835, 833, 711, 709, 610].map(at)).toEqual([0, 0, 1, 1, 2, 2])
  })

  it('goes left or right of a Quick dial in a line of them, and over or under the line', () => {
    // Two dials side by side: 488 to 588 and 612 to 712 across, 784 to 884 down.
    const items = drawnIn('bottom-centre', [item(true), item(true)])
    const at = (x: number, y = 834) => indexAt({ x, y }, 'bottom-centre', items)
    expect([500, 537, 539, 661, 663].map((x) => at(x))).toEqual([0, 0, 1, 1, 2])
    expect(at(500, 700)).toBe(2)
  })

  it.each(['top-centre', 'middle-centre', 'bottom-centre'] as const)(
    'reads a row that wraps as text, in %s',
    (slot) => {
      // Two to a line, on a page with room for no more.
      const items = arrange({
        page: { height: 900, width: 300 },
        stacks: { [slot]: [item(true), item(true), item(true), item(true)] },
      }).stacks[slot].items
      const [a, b, c, d] = items.map(({ box }) => box)
      const beside = (box: typeof a, by: number) =>
        indexAt({ x: box!.x + 50 + by, y: box!.y + 50 }, slot, items)
      expect([a, b, c, d].flatMap((box) => [beside(box, -9), beside(box, 9)])).toEqual([
        0, 1, 1, 2, 2, 3, 3, 4,
      ])
      // Between the lines is after the first.
      expect(indexAt({ x: 0, y: a!.y + 112 }, slot, items)).toBe(2)
    },
  )

  it('is past the whole of a row on the bottom edge when it is over it, and none of it under', () => {
    const items = arrange({
      page: { height: 900, width: 300 },
      stacks: { 'bottom-centre': [item(true), item(true), item(true)] },
    }).stacks['bottom-centre'].items
    const at = (y: number) => indexAt({ x: 150, y }, 'bottom-centre', items)
    expect([at(items[0]!.box.y - 5), at(895)]).toEqual([3, 0])
  })

  it.each(['top-centre', 'middle-centre', 'bottom-centre'] as const)(
    'has a dial join the row it is over or under, in %s',
    (slot) => {
      const items = arrange({
        page: { height: 900, width: 300 },
        stacks: { [slot]: [item(), item(true), item(true), item(true), item()] },
      }).stacks[slot].items
      const dials = items.slice(1, 4).map(({ box }) => box)
      const top = Math.min(...dials.map(({ y }) => y))
      const bottom = Math.max(...dials.map(({ height, y }) => y + height))
      const at = (y: number) => indexAt({ x: 150, y }, slot, items, true)
      // In the gap over the row, before its first; in the one under it, after its last.
      expect([at(top - 5), at(bottom + 5)]).toEqual([1, 4])
      // Past the middle of its neighbour, on the other side of that.
      const ends = [at(top - 24 - 60), at(bottom + 24 + 60)]
      expect(ends).toEqual(slot === 'bottom-centre' ? [5, 0] : [0, 5])
    },
  )

  it('leaves a dial that was the last line of a row where it was, when it is picked up', () => {
    const stack = [item(true), item(true), item(true)]
    const page = { height: 900, width: 300 }
    const all = arrange({ page, stacks: { 'bottom-centre': stack } }).stacks['bottom-centre'].items
    const { box } = all[2]!
    const point = { x: box.x + 50, y: box.y + 50 }
    expect(indexAt(point, 'bottom-centre', all, true, 2)).toBe(2)
  })

  it.each(['top-centre', 'middle-centre', 'bottom-centre'] as const)(
    'leaves a Widget between two rows of dials where it was, when it is picked up, in %s',
    (slot) => {
      const items = drawnIn(slot, [item(true), item(true), item(), item(true)])
      const { box } = items[2]!
      for (const x of [box.x + 5, box.x + 95])
        expect(indexAt({ x, y: box.y + 50 }, slot, items, false, 2)).toBe(2)
    },
  )

  it.each(['top-centre', 'middle-centre', 'bottom-centre'] as const)(
    'goes left or right in a line of dials of different heights, however low the point, in %s',
    (slot) => {
      const [tall, short] = drawnIn(slot, [item(true), { ...item(true), height: 60 }])
      const y = tall!.box.y + 90
      // Over the tall one, with the short one held; past the short one, with neither.
      expect(indexAt({ x: tall!.box.x + 10, y }, slot, [tall!, short!], true, 1)).toBe(0)
      expect(indexAt({ x: short!.box.x + 10, y }, slot, [tall!, short!], true)).toBe(1)
      // The tall one, picked up by its foot, stays before the short one.
      const foot = { x: tall!.box.x + 50, y }
      expect(indexAt(foot, slot, [tall!, short!], true, 0)).toBe(0)
    },
  )

  it('stacks Quick dials like anything else at the sides', () => {
    const items = drawnIn('top-left', [item(true), item(true)])
    expect(indexAt({ x: 119, y: 20 }, 'top-left', items)).toBe(0)
  })
})
