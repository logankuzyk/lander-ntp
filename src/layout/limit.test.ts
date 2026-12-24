import { describe, expect, it } from 'vitest'

import { canAdd, drawnCount, FREE_LIMIT, leavesReserve } from './limit'
import { checkLayout, type Layout, type Slot, SLOTS } from './slots'

const clock = (id: string, slot: Slot) => ({
  id,
  options: { showDate: false, showSeconds: false },
  slot,
  type: 'clock',
})

/** `n` Clocks, one to a Slot. */
const clocks = (n: number) =>
  SLOTS.slice(0, n).map((slot, i) => clock(`clock${String(i).padStart(3, '0')}`, slot))

const layoutOf = (...widgets: unknown[]): Layout => checkLayout({ v: 2, widgets })

describe('the Widget limit', () => {
  it('is eight for a free account (LR-17)', () => {
    expect(FREE_LIMIT).toEqual({ kind: 'count', max: 8 })
  })

  it('lets a Widget be added up to seven, and not at eight', () => {
    expect(canAdd(layoutOf())).toBe(true)
    expect(canAdd(layoutOf(...clocks(7)))).toBe(true)
    expect(canAdd(layoutOf(...clocks(8)))).toBe(false)
  })

  it('does not stop a stored Layout of nine from loading, and keeps adding off until it is under', () => {
    const nine = layoutOf(...clocks(9))
    expect(nine.widgets).toHaveLength(9)
    expect(canAdd(nine)).toBe(false)
  })

  it('counts a Widget at any size as one', () => {
    const [small, large, ...rest] = clocks(7)
    expect(drawnCount(layoutOf({ ...small, size: 'S' }, { ...large, size: 'L' }, ...rest))).toBe(7)
  })

  it('counts a Widget of a type this version does not know, and one waiting for setup', () => {
    const unknown = {
      id: 'unknown0',
      options: {},
      slot: 'bottom-left',
      type: 'future-widget',
    }
    // A Weather with no place yet: it shows its setup button, and is a Widget like any other.
    const weather = { id: 'weather0', options: {}, slot: 'bottom-left', type: 'weather' }
    const six = layoutOf(...clocks(6), unknown, weather)
    expect(drawnCount(six)).toBe(8)
    expect(canAdd(six)).toBe(false)
    expect(canAdd(layoutOf(...clocks(6), unknown))).toBe(true)
  })

  it('does not count what is kept but never drawn: a malformed Widget has no ×, and nothing to remove it by', () => {
    const malformed = { id: 'bad00000', options: {}, slot: 'nowhere', type: 'clock' }
    const layout = layoutOf(malformed, ...clocks(7))
    expect(layout.widgets).toHaveLength(8)
    expect(drawnCount(layout)).toBe(7)
    expect(canAdd(layout)).toBe(true)
  })

  it('is not there for an account that pays', () => {
    expect(canAdd(layoutOf(...clocks(9)), { kind: 'fit' })).toBe(true)
  })

  it('takes the limit as an argument, so that a different number can be tried', () => {
    expect(canAdd(layoutOf(...clocks(2)), { kind: 'count', max: 2 })).toBe(false)
    expect(canAdd(layoutOf(...clocks(1)), { kind: 'count', max: 2 })).toBe(true)
  })
})

it('leaves 1 KB of the 8,192 bytes that browser sync takes, its key and every byte counted', () => {
  const of = (bytes: number, letter = 'x') => {
    const rest = new TextEncoder().encode('layout' + JSON.stringify({ text: '' })).byteLength
    return { text: letter.repeat((bytes - rest) / new TextEncoder().encode(letter).byteLength) }
  }
  expect(leavesReserve(of(7168))).toBe(true)
  expect(leavesReserve(of(7169))).toBe(false)
  expect(leavesReserve(of(7170, 'é'))).toBe(false)
})
