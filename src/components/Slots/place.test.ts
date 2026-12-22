import { describe, expect, it } from 'vitest'

import type { ArrangeItem } from '@/layout/arrange'
import { checkLayout, type Slot, SLOTS } from '@/layout/slots'

import {
  canTake,
  fromTop,
  nearestWithRoom,
  type Place,
  placeOf,
  placesIn,
  type Step,
  stepFrom,
} from './place'

const layoutOf = (...widgets: [id: string, slot: Slot][]) =>
  checkLayout({
    v: 2,
    widgets: widgets.map(([id, slot]) => ({ id, options: {}, slot, type: 'clock' })),
  })

const anywhere = () => true

/** The places a Widget goes to as one key is pressed until it stops. */
const walk = (
  layout: ReturnType<typeof layoutOf>,
  step: Step,
  takes: (slot: Slot) => boolean = anywhere,
) => {
  const seen: string[] = []
  let at: Place | null = placeOf(layout, 'me')
  while (at && seen.length < 20) {
    seen.push(`${at.slot} ${at.index}`)
    at = stepFrom(layout, 'me', at, step, takes)
  }
  return seen
}

describe('stepFrom', () => {
  it('goes down every place in the column, over the three Slots, one at a time', () => {
    const layout = layoutOf(
      ['me', 'top-left'],
      ['a', 'top-left'],
      ['b', 'middle-left'],
      ['c', 'bottom-left'],
      ['elsewhere', 'top-right'],
    )
    expect(walk(layout, 'down')).toEqual([
      'top-left 0',
      'top-left 1',
      'middle-left 0',
      'middle-left 1',
      // Counted from the bottom edge, so from the top down its last place is first.
      'bottom-left 1',
      'bottom-left 0',
    ])
  })

  it('goes back up the same way', () => {
    const layout = layoutOf(['c', 'bottom-left'], ['me', 'middle-left'], ['a', 'top-left'])
    expect(walk(layout, 'up')).toEqual(['middle-left 0', 'top-left 1', 'top-left 0'])
  })

  it('passes over a Slot with no room', () => {
    const layout = layoutOf(['me', 'top-left'], ['b', 'middle-left'])
    expect(walk(layout, 'down', (slot) => slot !== 'middle-left')).toEqual([
      'top-left 0',
      'bottom-left 0',
    ])
  })

  it('goes across to the same place in the next column, or the last there is in a shorter stack', () => {
    const layout = layoutOf(
      ['a', 'top-left'],
      ['b', 'top-left'],
      ['me', 'top-left'],
      ['c', 'top-right'],
    )
    expect(walk(layout, 'right')).toEqual(['top-left 2', 'top-centre 0', 'top-right 0'])
    expect(stepFrom(layout, 'me', { index: 2, slot: 'top-left' }, 'left', anywhere)).toBeNull()
  })

  it('passes over a full column, and stays when there is nothing past it', () => {
    const layout = layoutOf(['me', 'middle-right'])
    expect(walk(layout, 'left', (slot) => slot !== 'middle-centre')).toEqual([
      'middle-right 0',
      'middle-left 0',
    ])
    expect(walk(layout, 'left', (slot) => slot === 'middle-right')).toEqual(['middle-right 0'])
  })
})

describe('nearestWithRoom', () => {
  it('is the place aimed at when it has room, else the nearest that has', () => {
    const takes = (_: Slot, index?: number) => index === 0 || index === 3
    const from = (index: number) => nearestWithRoom(takes, { index, slot: 'top-left' }, 3)?.index
    expect([0, 1, 2, 3].map(from)).toEqual([0, 0, 3, 3])
    expect(nearestWithRoom(() => false, { index: 1, slot: 'top-left' }, 3)).toBeNull()
  })

  it('finds a place in every Slot that is not full, on many pages', () => {
    let seed = 5
    const random = () =>
      (seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff) / 0x7fffffff
    const pick = <T>(from: readonly T[]) => from[Math.floor(random() * from.length)]!
    const dial: ArrangeItem = { height: 81, quickDial: true, width: 74 }
    const others = [
      [288, 182],
      [81, 63],
      [210, 200],
    ].map(([width, height]): ArrangeItem => ({ height: height!, quickDial: false, width: width! }))
    let uneven = 0
    for (let round = 0; round < 300; round++) {
      const stacks: Partial<Record<Slot, ArrangeItem[]>> = {}
      for (let count = 3 + Math.floor(random() * 6); count > 0; count--) {
        const isDial = random() < 0.45
        const slot = isDial ? 'bottom-centre' : pick(SLOTS)
        ;(stacks[slot] ??= []).push(isDial ? dial : pick(others))
      }
      const slot = pick(Object.keys(stacks) as Slot[])
      const from = { index: Math.floor(random() * stacks[slot]!.length), slot }
      const page = { height: 450 + random() * 450, width: 500 + random() * 940 }
      const asked = canTake({ page, stacks }, from, () => stacks[slot]![from.index])
      const answers = new Map<string, boolean>()
      const takes = (to: Slot, index?: number) => {
        const key = `${to} ${index}`
        if (!answers.has(key)) answers.set(key, asked(to, index))
        return answers.get(key)!
      }
      for (const to of SLOTS.filter((one) => one !== slot)) {
        const last = stacks[to]?.length ?? 0
        const places = Array.from({ length: last + 1 }, (_, index) =>
          nearestWithRoom(takes, { index, slot: to }, last),
        )
        expect(places.every((place) => (place !== null) === takes(to))).toBe(true)
        expect(places.every((place) => !place || takes(to, place.index))).toBe(true)
        if (takes(to) && places.some((place, index) => place?.index !== index)) uneven++
      }
    }
    // The pages it is about: ones with room at some places in a Slot and not at others.
    expect(uneven).toBeGreaterThan(5)
  })
})

describe('fromTop', () => {
  it('counts from the top in every Slot, with the Widget itself', () => {
    const layout = layoutOf(['me', 'top-left'], ['a', 'top-left'], ['b', 'bottom-left'])
    expect(fromTop(layout, 'me', { index: 1, slot: 'top-left' })).toEqual({ at: 2, count: 2 })
    expect(fromTop(layout, 'me', { index: 0, slot: 'bottom-left' })).toEqual({ at: 2, count: 2 })
    expect(fromTop(layout, 'me', { index: 1, slot: 'bottom-left' })).toEqual({ at: 1, count: 2 })
    expect(fromTop(layout, 'me', { index: 0, slot: 'top-right' })).toEqual({ at: 1, count: 1 })
  })
})

describe('a row of Quick dials', () => {
  const layout = checkLayout({
    v: 2,
    widgets: [
      ['clock', 'clock'],
      ['a', 'quick-dial'],
      ['b', 'quick-dial'],
      ['me', 'quick-dial'],
    ].map(([id, type]) => ({ id, options: {}, slot: 'bottom-centre', type })),
  })

  it('is walked from the left, then on to what is under it', () => {
    const places = placesIn(layout, 'me', 'bottom-centre')
    expect(places.map(({ index }) => index)).toEqual([1, 2, 3, 0])
    expect(walk(layout, 'up')).toEqual(
      expect.arrayContaining(['bottom-centre 3', 'bottom-centre 2', 'bottom-centre 1']),
    )
    expect(fromTop(layout, 'me', { index: 3, slot: 'bottom-centre' })).toEqual({ at: 3, count: 4 })
  })
})

describe('canTake', () => {
  const item = (height: number) => ({ height, quickDial: false, width: 100 })
  const page = { height: 832, width: 1200 }

  it('is no for a Slot the Widget would make something smaller in, and yes for its own', () => {
    // 800 of room: 600, a gap of 24 and 200 is 24 too much.
    const input = { page, stacks: { 'top-left': [item(200)], 'top-right': [item(600)] } }
    const takes = canTake(input, { index: 0, slot: 'top-left' }, () => item(200))
    expect(takes('top-right')).toBe(false)
    expect(takes('bottom-right', 0)).toBe(false)
    expect(takes('top-centre')).toBe(true)
    expect(takes('top-left', 5)).toBe(true)
  })

  it('goes by the size the Widget would have in the Slot asked about', () => {
    const input = { page, stacks: { 'middle-centre': [item(400)], 'top-left': [item(600)] } }
    const takes = canTake(input, { index: 0, slot: 'middle-centre' }, (slot) =>
      item(slot === 'top-left' ? 176 : 177),
    )
    expect(takes('top-left')).toBe(true)
    expect(takes('bottom-left')).toBe(false)
  })

  it('is no when the Widget is not where it was said to be', () => {
    const takes = canTake({ page, stacks: {} }, { index: 0, slot: 'top-left' }, () => undefined)
    expect(takes('top-right')).toBe(false)
  })
})
