import { describe, expect, it } from 'vitest'

import { arrange, type ArrangeInput, MIN_SCALE, PAGE_MARGIN, STACK_GAP } from './arrange'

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

    expect(result.columns.left).toBeCloseTo((200 - PAGE_MARGIN * 2 - 24) / 200)
    expect(result.stacks['top-left']?.scale).toBe(result.columns.left)
    expect(result.stacks['top-left']?.items[0]?.box).toEqual({
      height: 100 * result.columns.left,
      width: 80 * result.columns.left,
      x: PAGE_MARGIN,
      y: PAGE_MARGIN,
    })
    expect(result.content).toEqual({ height: 200, width: 400 })
  })
})

const item = (width: number, height: number, quickDial = false) => ({ height, quickDial, width })
const page = (width: number, height: number) => ({ height, width })

describe('shared Slot scales', () => {
  it('keeps top and bottom stacks apart by one gap when no middle stack is present', () => {
    const result = arrange({
      page: page(500, 300),
      stacks: { 'bottom-left': [item(80, 150)], 'top-left': [item(80, 150)] },
    })

    expect(result.columns.left).toBeCloseTo((300 - PAGE_MARGIN * 2 - 24) / 300)
    expect(
      result.stacks['top-left']?.box.y + result.stacks['top-left']!.box.height + 24,
    ).toBeCloseTo(result.stacks['bottom-left']!.box.y)
  })

  it('accounts for the middle stack meeting a tall top stack before total height runs out', () => {
    const result = arrange({
      page: page(500, 400),
      stacks: { 'middle-left': [item(80, 100)], 'top-left': [item(80, 150)] },
    })

    expect(result.columns.left).toBeCloseTo((400 / 2 - PAGE_MARGIN - 24) / 200)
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

    expect(result.rows.middle).toBeCloseTo((600 / 2 - PAGE_MARGIN - 24) / (200 + 320 / 2))
  })
})

describe('Quick dial rows and small pages', () => {
  it('wraps a neighbouring Quick dial run into centred lines at a stable width', () => {
    const result = arrange({
      page: page(600, 600),
      stacks: { 'middle-centre': [item(100, 80, true), item(100, 80, true), item(100, 80, true)] },
    })
    const dials = result.stacks['middle-centre']!.items

    expect(dials).toHaveLength(3)
    expect(dials[0]!.box.y).toBe(dials[1]!.box.y)
    expect(dials[2]!.box.y).toBeGreaterThan(dials[1]!.box.y)
    expect(dials[0]!.box.x + dials[1]!.box.x + dials[1]!.box.width).toBeCloseTo(600)
    expect(dials[2]!.box.x + dials[2]!.box.width / 2).toBeCloseTo(300)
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
    const { fits } = await import('./arrange')
    const stacks = { 'top-left': [item(80, 120)] }

    expect(fits(stacks, page(400, 220), { index: 1, item: item(80, 100), slot: 'top-left' })).toBe(
      false,
    )
    expect(fits(stacks, page(400, 220), { index: 1, item: item(80, 20), slot: 'top-left' })).toBe(
      true,
    )
  })

  it('accepts a move within a full Slot when it does not change the stack', async () => {
    const { fits } = await import('./arrange')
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
    const { fits } = await import('./arrange')

    expect(
      fits({ 'middle-centre': [item(700, 80)] }, page(400, 500), {
        index: 1,
        item: item(800, 80),
        slot: 'middle-centre',
      }),
    ).toBe(false)
  })

  it('refuses more vertical scrolling below the minimum scale', async () => {
    const { fits } = await import('./arrange')

    expect(
      fits({ 'top-left': [item(80, 400)] }, page(400, 220), {
        index: 1,
        item: item(80, 20),
        slot: 'top-left',
      }),
    ).toBe(false)
  })

  it('refuses a change that lowers a row scale even when another row already sets the content width', async () => {
    const { fits } = await import('./arrange')

    expect(
      fits({ 'bottom-centre': [item(1200, 30)], 'top-centre': [item(1000, 30)] }, page(400, 500), {
        index: 1,
        item: item(1200, 30),
        slot: 'top-centre',
      }),
    ).toBe(false)
  })

  it('treats a negative insertion index as the beginning when that changes dial wrapping', async () => {
    const { fits } = await import('./arrange')

    expect(
      fits(
        {
          'middle-centre': [item(120, 50, true), item(200, 50), item(20, 50, true)],
          'middle-left': [item(400, 50)],
        },
        page(650, 400),
        { index: -1, item: item(120, 50, true), slot: 'middle-centre' },
      ),
    ).toBe(false)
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
    expect(dials[0]!.box.x).toBe(PAGE_MARGIN)
    expect(dials[1]!.box.x).toBe(PAGE_MARGIN)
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
      const result = arrange({ page: page(390 + (seed % 3) * 120, 400 + (seed % 4) * 100), stacks })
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

      for (const box of drawn) {
        expect(box.x).toBeGreaterThanOrEqual(PAGE_MARGIN - tolerance)
        expect(box.y).toBeGreaterThanOrEqual(PAGE_MARGIN - tolerance)
        expect(box.x + box.width).toBeLessThanOrEqual(
          result.content.width - PAGE_MARGIN + tolerance,
        )
        expect(box.y + box.height).toBeLessThanOrEqual(
          result.content.height - PAGE_MARGIN + tolerance,
        )
      }
      for (let first = 0; first < drawn.length; first++) {
        for (let second = first + 1; second < drawn.length; second++) {
          const a = drawn[first]!
          const b = drawn[second]!
          if (
            a.name.split('-')[0] !== b.name.split('-')[0] &&
            a.name.split('-')[1] !== b.name.split('-')[1]
          )
            continue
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
