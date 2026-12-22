import { describe, expect, it } from 'vitest'

import { syncBytes } from '../fixtures'
import {
  add,
  checkLayout,
  deriveLayout,
  fromCells,
  move,
  remove,
  restore,
  setOptions,
  setSize,
  SLOTS,
  storedLayout,
} from './index'

describe('checkLayout', () => {
  it('reads version 2 Widgets in Slots and keeps unknown data', () => {
    const raw = {
      added: { kept: true },
      v: 2,
      widgets: [
        { id: 'clock000', options: { showDate: true }, slot: 'middle-centre', type: 'clock' },
        { fromFuture: 7, id: 'future00', options: {}, slot: 'top-left', type: 'future' },
      ],
    }

    const layout = checkLayout(raw)

    expect(SLOTS).toEqual([
      'top-left',
      'top-centre',
      'top-right',
      'middle-left',
      'middle-centre',
      'middle-right',
      'bottom-left',
      'bottom-centre',
      'bottom-right',
    ])
    expect(layout.extra).toEqual({ added: { kept: true } })
    expect(layout.widgets.map((widget) => widget.kind)).toEqual(['known', 'unknown'])
    expect(layout.widgets[1]).toMatchObject({ kind: 'unknown', placed: raw.widgets[1] })
  })

  it('keeps malformed entries, including unknown Slots and bad sizes, without drawing them', () => {
    const layout = checkLayout({
      v: 2,
      widgets: [
        { id: 'badslot0', options: {}, slot: 'centre', type: 'clock' },
        { id: 'badsize0', options: {}, size: 'XL', slot: 'middle-centre', type: 'clock' },
        { id: 'good0000', options: {}, size: 'L', slot: 'middle-centre', type: 'clock' },
      ],
    })

    expect(layout.widgets.map((widget) => widget.kind)).toEqual(['malformed', 'malformed', 'known'])
  })

  it.each(['future', 0])('keeps an invalid stored version %s read-only', (v) => {
    const layout = checkLayout({ v, widgets: [] })
    expect(layout.readOnly).toBe(true)
    expect(add({ layout }, 'clock', () => true)).toEqual({ ok: false, reason: 'read only' })
  })
})

describe('fromCells', () => {
  it('assigns a centre on a third boundary to the Slot on its right and below', () => {
    const layout = fromCells({
      v: 1,
      widgets: [
        { col: 4, h: 2, id: 'boundary', options: {}, row: 3, size: 'extra', type: 'future', w: 2 },
      ],
    })

    expect(storedLayout(layout).widgets).toEqual([
      { id: 'boundary', options: {}, slot: 'middle-centre', type: 'future' },
    ])
  })

  it('sorts each stack in its screen reading direction and leaves malformed v1 data intact', () => {
    const layout = fromCells({
      v: 1,
      widgets: [
        { col: 1, h: 1, id: 'bottomTop', options: {}, row: 6, type: 'future', w: 1 },
        { col: 1, h: 1, id: 'bottomLow', options: {}, row: 7, type: 'future', w: 1 },
        { col: 0, h: 1, id: 'broken00', options: {}, row: 1, type: 'future', w: 1 },
      ],
    })

    expect(storedLayout(layout).widgets.map((widget) => widget.id)).toEqual([
      'bottomLow',
      'bottomTop',
      'broken00',
    ])
    expect(storedLayout(layout).widgets[2]).toMatchObject({ col: 0, h: 1, row: 1, w: 1 })
  })

  it('orders ties on a row from left to right', () => {
    const layout = fromCells({
      v: 1,
      widgets: [
        { col: 3, h: 1, id: 'right000', options: {}, row: 1, type: 'future', w: 1 },
        { col: 1, h: 1, id: 'left0000', options: {}, row: 1, type: 'future', w: 1 },
      ],
    })

    expect(storedLayout(layout).widgets.map((widget) => widget.id)).toEqual([
      'left0000',
      'right000',
    ])
  })
})

describe('deriveLayout', () => {
  it('puts enabled Clock and Weather in their home Slots at Medium and keeps disabled options waiting', () => {
    const settings = {
      clock: { enabled: true, hour12: true, showDate: true, showSeconds: false },
      weather: {
        enabled: false,
        fields: [
          { id: 'highLow', shown: true },
          { id: 'location', shown: false },
          { id: 'sun', shown: false },
          { id: 'condition', shown: false },
          { id: 'feelsLike', shown: false },
        ],
        followDevice: false,
        place: null,
        unit: 'celsius',
      },
    }

    const layout = deriveLayout(settings as never)

    expect(storedLayout(layout)).toMatchObject({
      v: 2,
      waiting: { weather: { followDevice: false, place: null, unit: 'celsius' } },
      widgets: [
        { id: 'clock000', options: { showDate: true }, slot: 'middle-centre', type: 'clock' },
      ],
    })
    expect(storedLayout(layout).widgets[0]).not.toHaveProperty('size')
  })
})

describe('Slot changes', () => {
  const room = () => true

  it('adds at the home Slot and takes waiting options, then tries nearest Slots when full', () => {
    const before = checkLayout({
      v: 2,
      waiting: { clock: { showDate: true, showSeconds: false } },
      widgets: [],
    })
    const first = add({ layout: before }, 'clock', room)
    expect(first).toMatchObject({
      layout: { widgets: [{ placed: { options: { showDate: true }, slot: 'middle-centre' } }] },
      ok: true,
    })
    if (!first.ok) return
    expect(first.layout.waiting).toBeUndefined()

    const packed = checkLayout({
      v: 2,
      widgets: SLOTS.slice(0, 7).map((slot, index) => ({
        id: `widget${index}`,
        options: {},
        slot,
        type: 'future',
      })),
    })
    const next = add({ layout: packed }, 'clock', (slot) => slot === 'middle-left')
    expect(next.ok && next.layout.widgets.at(-1)).toMatchObject({ placed: { slot: 'middle-left' } })
  })

  it('uses an own waiting key even when its value is falsy', () => {
    const layout = checkLayout({ v: 2, waiting: { clock: false }, widgets: [] })
    const added = add({ layout }, 'clock', room)
    expect(added.ok && added.layout.waiting).toBeUndefined()
  })

  it('uses the Weather home Slot and refuses an add at exactly the Widget limit', () => {
    const weather = add(
      { layout: checkLayout({ v: 2, widgets: [] }) },
      'weather',
      (slot) => slot === 'top-right',
    )
    expect(weather.ok && weather.layout.widgets[0]).toMatchObject({ placed: { slot: 'top-right' } })

    const eight = checkLayout({
      v: 2,
      widgets: Array.from({ length: 8 }, (_, index) => ({
        id: `limit${index}`,
        options: {},
        slot: 'top-left',
        type: 'future',
      })),
    })
    expect(add({ layout: eight }, 'clock', room)).toEqual({ ok: false, reason: 'at limit' })
  })

  it('moves within drawable order, refuses a full different Slot, and returns the same Layout for no change', () => {
    const before = checkLayout({
      v: 2,
      widgets: [
        { id: 'first000', options: {}, slot: 'top-left', type: 'future' },
        { raw: 'kept' },
        { id: 'second00', options: {}, slot: 'top-left', type: 'future' },
        { id: 'third000', options: {}, slot: 'top-right', type: 'future' },
      ],
    })
    const moved = move({ layout: before }, 'first000', 'top-left', 1, room)
    expect(moved.ok && storedLayout(moved.layout).widgets.map((widget) => widget.id)).toEqual([
      'second00',
      undefined,
      'first000',
      'third000',
    ])
    expect(move({ layout: before }, 'third000', 'top-left', 0, () => false)).toMatchObject({
      ok: false,
      reason: 'full',
    })
    const unchanged = move({ layout: before }, 'first000', 'top-left', 0, room)
    expect(unchanged.ok && unchanged.layout).toBe(before)
  })

  it('removes and restores the Widget in its Slot, and changes size and checked options', () => {
    const before = checkLayout({
      v: 2,
      widgets: [
        {
          id: 'clock000',
          options: { showDate: false, showSeconds: false },
          slot: 'middle-centre',
          type: 'clock',
        },
      ],
    })
    const removed = remove({ layout: before }, 'clock000')
    expect(removed.ok && removed.layout.widgets).toEqual([])
    if (!removed.ok) return
    const restored = restore({ layout: removed.layout }, removed.removed, room)
    expect(restored.ok && storedLayout(restored.layout).widgets[0]).toMatchObject({
      slot: 'middle-centre',
    })
    const large = setSize({ layout: before }, 'clock000', 'L')
    expect(large.ok && storedLayout(large.layout).widgets[0]).toHaveProperty('size', 'L')
    if (!large.ok) return
    const medium = setSize({ layout: large.layout }, 'clock000', 'M')
    expect(medium.ok && storedLayout(medium.layout).widgets[0]).not.toHaveProperty('size')
    const changed = setOptions({ layout: before }, 'clock000', { showDate: true })
    expect(changed.ok && storedLayout(changed.layout).widgets[0]?.options.showDate).toBe(true)
  })

  it('restores to the nearest Slot with room and leaves an existing id alone', () => {
    const removedWidget = {
      id: 'clock000',
      options: { showDate: false, showSeconds: false },
      slot: 'middle-centre' as const,
      type: 'clock',
    }
    const empty = checkLayout({ v: 2, widgets: [] })
    const removed = remove({ layout: checkLayout({ v: 2, widgets: [removedWidget] }) }, 'clock000')
    if (!removed.ok) return
    const nearest = restore({ layout: empty }, removed.removed, (slot) => slot === 'top-centre')
    expect(nearest.ok && storedLayout(nearest.layout).widgets[0]?.slot).toBe('top-centre')

    const existing = checkLayout({ v: 2, widgets: [removedWidget] })
    const returned = restore({ layout: existing }, removed.removed, room)
    expect(returned.ok && returned.layout).toBe(existing)
  })

  it('keeps eight Quick dials with long labels and URLs below the sync item limit with 1 KB spare', () => {
    const layout = checkLayout({
      v: 2,
      widgets: Array.from({ length: 8 }, (_, index) => ({
        id: `dial${index}00`,
        options: {
          colour: '#ffffff',
          icon: null,
          label: 'Reading list and reference links '.repeat(5),
          newTab: false,
          showIcon: true,
          url: `https://example.com/${'path-to-a-useful-resource-'.repeat(12)}`,
        },
        slot: 'bottom-centre',
        type: 'quick-dial',
      })),
    })
    const bytes = syncBytes('layout', storedLayout(layout))

    expect(bytes).toBeLessThanOrEqual(8192 - 1024)
  })

  it('keeps over-limit Layouts whole, refuses more adds, and keeps a newer Layout read-only', () => {
    const eight = checkLayout({
      v: 2,
      widgets: Array.from({ length: 9 }, (_, index) => ({
        id: `future${index}`,
        options: {},
        slot: 'top-left',
        type: 'future',
      })),
    })
    expect(eight.widgets).toHaveLength(9)
    expect(add({ layout: eight }, 'clock', () => true)).toEqual({ ok: false, reason: 'at limit' })

    const future = checkLayout({ v: 3, widgets: [] })
    expect(add({ layout: future }, 'clock', () => true)).toEqual({ ok: false, reason: 'read only' })
  })
})
