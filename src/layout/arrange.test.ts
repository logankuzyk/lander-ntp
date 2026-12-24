import { describe, expect, it } from 'vitest'

import { arrange, type ArrangeInput, fits, MIN_SCALE, PAGE_MARGIN, STACK_GAP } from './arrange'

const oneTallTopStack = (): ArrangeInput => ({
  page: { height: 200, width: 400 },
  stacks: {
    'top-left': [
      { height: 100, quickDial: false, width: 80 },
      { height: 100, quickDial: false, width: 80 },
    ],
  },
})

describe('arrange', () => {
  it('shrinks a tall stack to its column scale and starts it at the page margin', () => {
    const result = arrange(oneTallTopStack())

    expect(result.columns.left).toBeCloseTo((200 - PAGE_MARGIN.y * 2 - 24) / 200)
    expect(result.stacks['top-left']?.scale).toBe(result.columns.left)
    expect(result.stacks['top-left']?.items[0]?.box).toEqual({
      height: 100 * result.columns.left,
      width: 80 * result.columns.left,
      x: PAGE_MARGIN.x,
      y: PAGE_MARGIN.y,
    })
    expect(result.content).toEqual({ height: 200, width: 400 })
  })
})

const item = (width: number, height: number, quickDial = false) => ({ height, quickDial, width })
const page = (width: number, height: number) => ({ height, width })

describe('bottom Slot order', () => {
  it('places the first item on the bottom edge and the next item above it', () => {
    const result = arrange({
      page: page(600, 600),
      stacks: { 'bottom-left': [item(80, 40), item(80, 60)] },
    })
    const stack = result.stacks['bottom-left']!
    const [first, second] = stack.items

    expect(first!.box.y + first!.box.height).toBeCloseTo(stack.box.y + stack.box.height)
    expect(second!.box.y + second!.box.height + STACK_GAP).toBeCloseTo(first!.box.y)
  })

  it('puts the last line of a row of Quick dials that wraps on the bottom edge', () => {
    const result = arrange({
      page: page(390, 600),
      stacks: { 'bottom-centre': Array.from({ length: 8 }, () => item(80, 50, true)) },
    })
    const stack = result.stacks['bottom-centre']!
    const [first, second, , fourth] = stack.items

    expect(first!.box.y).toBe(second!.box.y)
    expect(first!.box.x).toBeLessThan(second!.box.x)
    expect(fourth!.box.y).toBeGreaterThan(first!.box.y)
    const { height, y } = stack.items.at(-1)!.box
    expect(y + height).toBeCloseTo(stack.box.y + stack.box.height)
  })
})

describe('shared Slot scales', () => {
  it('keeps top and bottom stacks apart by one gap when no middle stack is present', () => {
    const result = arrange({
      page: page(500, 300),
      stacks: { 'bottom-left': [item(80, 150)], 'top-left': [item(80, 150)] },
    })

    expect(result.columns.left).toBeCloseTo((300 - PAGE_MARGIN.y * 2 - 24) / 300)
    expect(
      result.stacks['top-left']?.box.y + result.stacks['top-left']!.box.height + 24,
    ).toBeCloseTo(result.stacks['bottom-left']!.box.y)
  })

  it('accounts for the middle stack meeting a tall top stack before total height runs out', () => {
    const result = arrange({
      page: page(500, 400),
      stacks: { 'middle-left': [item(80, 100)], 'top-left': [item(80, 150)] },
    })

    expect(result.columns.left).toBeCloseTo((400 / 2 - PAGE_MARGIN.y - 24) / 200)
  })

  it('lets a centre Clock use more than a third when the side Slots are empty', () => {
    const result = arrange({ page: page(500, 500), stacks: { 'middle-centre': [item(420, 80)] } })

    expect(result.rows.middle).toBeCloseTo(1)
    expect(result.stacks['middle-centre']?.box.width).toBe(420)
  })

  it('shrinks the centre row when a busy side Slot leaves less room', () => {
    const result = arrange({
      page: page(600, 500),
      stacks: { 'middle-centre': [item(320, 80)], 'middle-left': [item(200, 80)] },
    })

    expect(result.rows.middle).toBeCloseTo((600 / 2 - PAGE_MARGIN.x - 24) / (200 + 320 / 2))
  })
})

describe('Quick dial wrapping before shared scaling', () => {
  it('keeps the natural-size wrap stable when the shared row scale could later fit more', () => {
    const result = arrange({
      page: page(390, 800),
      stacks: {
        'middle-centre': [item(80, 40, true), item(80, 40, true), item(300, 60)],
        'middle-left': [item(100, 60)],
      },
    })
    const dials = result.stacks['middle-centre']!.items

    expect(result.rows.middle).toBeLessThan(1)
    expect(dials[1]!.box.y).toBeGreaterThan(dials[0]!.box.y)
  })
})

describe('Quick dial rows and small pages', () => {
  it('centres a Quick dial line in its Slot', () => {
    const result = arrange({
      page: page(600, 600),
      stacks: { 'middle-centre': [item(100, 80, true), item(100, 80, true), item(100, 80, true)] },
    })
    const dials = result.stacks['middle-centre']!.items

    expect(dials).toHaveLength(3)
    expect(dials[0]!.box.y).toBe(dials[1]!.box.y)
    expect(dials[2]!.box.y).toBe(dials[1]!.box.y)
    expect(dials[0]!.box.x).toBeLessThan(dials[1]!.box.x)
    expect(dials[2]!.box.x).toBeGreaterThan(dials[1]!.box.x)
  })

  it.each([800, 400])(
    'grows a %i-pixel page below the minimum scale instead of hiding a Widget',
    (height) => {
      const result = arrange({
        page: page(390, height),
        stacks: { 'middle-centre': [item(180, 700), item(180, 700)] },
      })

      expect(result.stacks['middle-centre']?.scale).toBe(MIN_SCALE)
      expect(result.content.height).toBeGreaterThan(height)
      expect(result.stacks['middle-centre']?.items).toHaveLength(2)
    },
  )
})

describe('fits', () => {
  it('refuses changes that require further shrinking or scrolling', async () => {
    const stacks = { 'top-left': [item(80, 120)] }

    expect(fits(stacks, page(400, 220), { index: 1, item: item(80, 100), slot: 'top-left' })).toBe(
      false,
    )
    expect(fits(stacks, page(400, 220), { index: 1, item: item(80, 20), slot: 'top-left' })).toBe(
      true,
    )
  })

  it('accepts a move within a full Slot when it does not change the stack', async () => {
    const stacks = { 'top-left': [item(80, 100), item(80, 100)] }

    expect(
      fits(stacks, page(400, 220), {
        from: { index: 1, slot: 'top-left' },
        index: 0,
        item: item(80, 100),
        slot: 'top-left',
      }),
    ).toBe(true)
  })
})

describe('fits edge cases', () => {
  it('refuses a change that increases horizontal scrolling while both scales stay at the minimum', async () => {
    expect(
      fits({ 'middle-centre': [item(700, 80)] }, page(400, 500), {
        index: 1,
        item: item(800, 80),
        slot: 'middle-centre',
      }),
    ).toBe(false)
  })

  it('refuses more vertical scrolling below the minimum scale', async () => {
    expect(
      fits({ 'top-left': [item(80, 400)] }, page(400, 220), {
        index: 1,
        item: item(80, 20),
        slot: 'top-left',
      }),
    ).toBe(false)
  })

  it('refuses a change that lowers a row scale even when another row already sets the content width', async () => {
    expect(
      fits({ 'bottom-centre': [item(1200, 30)], 'top-centre': [item(1000, 30)] }, page(400, 500), {
        index: 1,
        item: item(1200, 30),
        slot: 'top-centre',
      }),
    ).toBe(false)
  })

  it('honours index zero when placing a Quick dial before a normal Widget', async () => {
    expect(
      fits(
        {
          'bottom-centre': [item(200, 20), item(20, 80, true)],
          'bottom-left': [item(500, 80)],
        },
        page(1440, 290),
        { index: 0, item: item(120, 200, true), slot: 'bottom-centre' },
      ),
    ).toBe(false)
  })

  it('accepts a same-size Quick dial reorder within the row-scale tolerance', async () => {
    const stacks = {
      'middle-centre': [item(100.3, 20, true), item(100.1, 20, true), item(100.2, 20, true)],
    }

    expect(
      arrange({
        page: page(388.59999999999997, 400),
        stacks: {
          'middle-centre': [item(100.1, 20, true), item(100.2, 20, true), item(100.3, 20, true)],
        },
      }).rows.middle,
    ).toBeLessThan(arrange({ page: page(388.59999999999997, 400), stacks }).rows.middle)
    expect(
      fits(stacks, page(388.59999999999997, 400), {
        from: { index: 0, slot: 'middle-centre' },
        index: 2,
        item: item(100.3, 20, true),
        slot: 'middle-centre',
      }),
    ).toBe(true)
  })

  it('treats a negative insertion index as the beginning when that changes dial wrapping', async () => {
    expect(
      fits(
        {
          'bottom-centre': [item(120, 20, true), item(200, 20), item(20, 80, true)],
          'bottom-left': [item(500, 80)],
        },
        page(1440, 372),
        { index: -1, item: item(120, 200, true), slot: 'bottom-centre' },
      ),
    ).toBe(false)
  })
})

describe('stacks that share neither a column nor a row', () => {
  const overlap = (a: { height: number; width: number; x: number; y: number }, b: typeof a) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

  it('leaves them alone while they do not meet', () => {
    const { columns, rows } = arrange({
      page: page(1440, 900),
      stacks: { 'middle-centre': [item(400, 150)], 'top-left': [item(232, 700)] },
    })
    expect([columns.left, columns.centre, rows.top, rows.middle]).toEqual([1, 1, 1, 1])
  })

  it('shrinks both, as little as it can, where a tall one at the side meets a wide one in the middle', () => {
    const { columns, content, rows, stacks } = arrange({
      page: page(600, 900),
      stacks: { 'middle-centre': [item(200, 100)], 'top-left': [item(232, 500)] },
    })
    // Side by side they need 232 and half of 200 in half of the 560 there is, less a gap.
    const beside = (280 - STACK_GAP) / 332
    expect([rows.top, rows.middle]).toEqual([expect.closeTo(beside), expect.closeTo(beside)])
    expect([columns.left, columns.centre]).toEqual([1, 1])
    expect(content).toEqual({ height: 900, width: 600 })
    expect(overlap(stacks['top-left'].box, stacks['middle-centre'].box)).toBe(false)
  })

  it('makes the page longer when they cannot be side by side even at the smallest scale', () => {
    const { content, stacks } = arrange({
      page: page(390, 400),
      stacks: { 'middle-centre': [item(200, 100)], 'top-left': [item(232, 408)] },
    })
    expect(content.width).toBe(390)
    expect(content.height).toBeGreaterThan(400)
    const [side, middle] = [stacks['top-left'].box, stacks['middle-centre'].box]
    expect(middle.y - (side.y + side.height)).toBeCloseTo(STACK_GAP)
  })

  it('has no room for a Widget that would meet one in another row and column', () => {
    const stacks = { 'top-left': [item(232, 500)] }
    const change = (width: number) =>
      fits(stacks, page(600, 900), { index: 0, item: item(width, 100), slot: 'middle-centre' })
    expect(change(40)).toBe(true)
    expect(change(200)).toBe(false)
  })
})

describe('the page’s middle line', () => {
  const lowered = { height: 844, middle: 450, width: 1440 }

  it('centres the middle row on it, and leaves the top and bottom stacks where they were', () => {
    const { stacks } = arrange({
      page: lowered,
      stacks: {
        'bottom-left': [item(80, 60)],
        'middle-left': [item(100, 100)],
        'top-left': [item(80, 60)],
      },
    })

    expect(stacks['middle-left'].box.y + 50).toBe(450)
    expect(stacks['top-left'].box.y).toBe(PAGE_MARGIN.y)
    expect(stacks['bottom-left'].box.y + 60).toBe(844 - PAGE_MARGIN.y)
  })

  it('has less room under it than over it', () => {
    const middle = [item(100, 100)]
    const column = (slot: 'bottom-left' | 'top-left', height: number) =>
      arrange({ page: lowered, stacks: { 'middle-left': middle, [slot]: [item(80, height)] } })
        .columns.left

    // 450 less half the middle stack, a gap and the margin; under it, 56 less than that.
    expect(column('top-left', 360)).toBe(1)
    expect(column('top-left', 361)).toBeLessThan(1)
    expect(column('bottom-left', 304)).toBe(1)
    expect(column('bottom-left', 305)).toBeLessThan(1)
  })

  it('keeps a middle stack alone off the margins, and scrolls when it cannot', () => {
    const { content, stacks } = arrange({
      page: { height: 200, middle: 128, width: 400 },
      stacks: { 'middle-left': [item(80, 300)] },
    })

    // 300 at 0.6 is 180, with a margin over and under it and the line 28 low.
    expect(content.height).toBeCloseTo(180 + 2 * 28 + 2 * PAGE_MARGIN.y)
    expect(stacks['middle-left'].box.y + 180).toBeCloseTo(content.height - PAGE_MARGIN.y)
  })
})

describe('Quick dial wrapping', () => {
  it('keeps eight 80-pixel dials in one line at 1440 pixels with empty neighbours', () => {
    const result = arrange({
      page: page(1440, 900),
      stacks: { 'bottom-centre': Array.from({ length: 8 }, () => item(80, 40, true)) },
    })
    const dials = result.stacks['bottom-centre']!.items

    expect(new Set(dials.map(({ box }) => box.y)).size).toBe(1)
    expect(result.stacks['bottom-centre']!.box.width).toBe(8 * 80 + 7 * STACK_GAP)
  })

  it('keeps a line that is exactly as wide as the room there is, and wraps one that is not', () => {
    // Three dials and two gaps are 288, which a page of 328 has between its margins.
    const lines = (width: number) =>
      new Set(
        arrange({
          page: page(width, 900),
          stacks: { 'top-centre': [item(80, 40, true), item(80, 40, true), item(80, 40, true)] },
        }).stacks['top-centre'].items.map(({ box }) => box.y),
      ).size
    expect(lines(328)).toBe(1)
    expect(lines(327)).toBe(2)
  })

  it('has the first line of a row that wraps at its top, in a bottom Slot too, over what is on the edge', () => {
    const { items } = arrange({
      page: page(327, 900),
      stacks: {
        'bottom-centre': [
          item(100, 50),
          item(80, 40, true),
          item(80, 40, true),
          item(80, 40, true),
          item(100, 60),
        ],
      },
    }).stacks['bottom-centre']
    const [edge, first, second, third, over] = items.map(({ box }) => box)
    expect(first!.y).toBe(second!.y)
    expect(first!.x).toBeLessThan(second!.x)
    // Down the page: what is over the row, its two lines, and what is on the edge.
    const tops = [over!, first!, third!, edge!].map(({ y }) => y)
    expect(tops).toEqual([
      900 - 16 - 50 - 24 - 40 - 24 - 40 - 24 - 60,
      900 - 16 - 50 - 24 - 40 - 24 - 40,
      900 - 16 - 50 - 24 - 40,
      900 - 16 - 50,
    ])
  })

  it('wraps around a 500-pixel neighbour without shrinking the row', () => {
    const result = arrange({
      page: page(1440, 900),
      stacks: {
        'bottom-centre': Array.from({ length: 8 }, () => item(80, 40, true)),
        'bottom-left': [item(500, 80)],
      },
    })

    expect(result.rows.bottom).toBe(1)
    expect(
      new Set(result.stacks['bottom-centre']!.items.map(({ box }) => box.y)).size,
    ).toBeGreaterThan(1)
  })

  it('wraps three 80-pixel dials per line at 390 pixels with empty neighbours', () => {
    const result = arrange({
      page: page(390, 800),
      stacks: { 'middle-centre': Array.from({ length: 8 }, () => item(80, 40, true)) },
    })
    const rows = result.stacks['middle-centre']!.items.map(({ box }) => box.y)

    expect(rows[0]).toBe(rows[1])
    expect(rows[1]).toBe(rows[2])
    expect(rows[3]).toBeGreaterThan(rows[2]!)
    expect(rows[3]).toBe(rows[4])
    expect(rows[4]).toBe(rows[5])
    expect(rows[6]).toBeGreaterThan(rows[5]!)
    expect(result.stacks['middle-centre']!.box.width).toBe(3 * 80 + 2 * STACK_GAP)
  })
})

describe('line widths', () => {
  it('measures each group at the scale before choosing the widest line', () => {
    const result = arrange({
      page: page(440, 500),
      stacks: { 'middle-centre': [item(400, 40), item(30, 40, true), item(30, 40, true)] },
    })

    expect(result.rows.middle).toBe(1)
    expect(result.stacks['middle-centre']!.box.width).toBe(400)
  })
})

describe('Quick dials outside the centre column', () => {
  it('puts each side Quick dial on its own line', () => {
    const result = arrange({
      page: page(600, 600),
      stacks: { 'middle-left': [item(80, 60, true), item(80, 60, true)] },
    })
    const dials = result.stacks['middle-left']!.items

    expect(dials[1]!.box.y - dials[0]!.box.y).toBeCloseTo(60 * dials[0]!.scale + STACK_GAP)
    expect(dials[0]!.box.x).toBe(PAGE_MARGIN.x)
    expect(dials[1]!.box.x).toBe(PAGE_MARGIN.x)
  })
})

describe('arranged boxes', () => {
  it('keeps generated stacks inside the content box with at least one gap between neighbours', () => {
    for (let seed = 1; seed <= 80; seed++) {
      const stacks: Partial<Record<import('./arrange').Slot, ReturnType<typeof item>[]>> = {}
      for (const name of [
        'top-left',
        'top-centre',
        'top-right',
        'middle-left',
        'middle-centre',
        'middle-right',
        'bottom-left',
        'bottom-centre',
        'bottom-right',
      ] as const) {
        const count = (seed * (name.length + 1)) % 4
        stacks[name] = Array.from({ length: count }, (_, index) =>
          item(35 + ((seed + index * 17) % 180), 30 + ((seed * 3 + index * 23) % 160)),
        )
      }
      const height = 400 + (seed % 4) * 100
      const result = arrange({
        // Half of them with the page's middle line under the middle of the room there is.
        page: { ...page(390 + (seed % 3) * 120, height), middle: height / 2 + (seed % 2) * 28 },
        stacks,
      })
      const names = [
        'top-left',
        'top-centre',
        'top-right',
        'middle-left',
        'middle-centre',
        'middle-right',
        'bottom-left',
        'bottom-centre',
        'bottom-right',
      ] as const
      const drawn = names
        .filter((name) => result.stacks[name].items.length)
        .map((name) => ({ name, ...result.stacks[name].box }))
      const tolerance = 1e-6

      for (const name of names) {
        const row = name.split('-')[0]
        const stack = result.stacks[name]
        const items = stack.items
        for (const item of items) {
          expect(item.box.x).toBeGreaterThanOrEqual(stack.box.x - tolerance)
          expect(item.box.y).toBeGreaterThanOrEqual(stack.box.y - tolerance)
          expect(item.box.x + item.box.width).toBeLessThanOrEqual(
            stack.box.x + stack.box.width + tolerance,
          )
          expect(item.box.y + item.box.height).toBeLessThanOrEqual(
            stack.box.y + stack.box.height + tolerance,
          )
        }
        for (let index = 1; index < items.length; index++) {
          if (items[index]!.box.y === items[index - 1]!.box.y) {
            expect(items[index]!.box.x).toBeGreaterThanOrEqual(items[index - 1]!.box.x)
          } else if (row === 'bottom') {
            expect(items[index]!.box.y).toBeLessThan(items[index - 1]!.box.y)
          } else {
            expect(items[index]!.box.y).toBeGreaterThan(items[index - 1]!.box.y)
          }
        }
      }
      for (const box of drawn) {
        expect(box.x).toBeGreaterThanOrEqual(PAGE_MARGIN.x - tolerance)
        expect(box.y).toBeGreaterThanOrEqual(PAGE_MARGIN.y - tolerance)
        expect(box.x + box.width).toBeLessThanOrEqual(
          result.content.width - PAGE_MARGIN.x + tolerance,
        )
        expect(box.y + box.height).toBeLessThanOrEqual(
          result.content.height - PAGE_MARGIN.y + tolerance,
        )
      }
      for (let first = 0; first < drawn.length; first++) {
        for (let second = first + 1; second < drawn.length; second++) {
          const a = drawn[first]!
          const b = drawn[second]!
          const horizontalGap = Math.max(a.x - (b.x + b.width), b.x - (a.x + a.width))
          const verticalGap = Math.max(a.y - (b.y + b.height), b.y - (a.y + a.height))
          expect(
            Math.max(horizontalGap, verticalGap),
            `${seed}: ${JSON.stringify([a, b])}`,
          ).toBeGreaterThanOrEqual(STACK_GAP - tolerance)
        }
      }
      expect(
        Object.values(result.columns).every((scale) => scale >= MIN_SCALE && scale <= 1),
        `${seed}: ${JSON.stringify(result.columns)} ${JSON.stringify(result.content)}`,
      ).toBe(true)
      expect(Object.values(result.rows).every((scale) => scale >= MIN_SCALE && scale <= 1)).toBe(
        true,
      )
    }
  })
})
