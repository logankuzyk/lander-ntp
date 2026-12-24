import { describe, expect, it } from 'vitest'

import { clockDefinition } from '@/widgets/Clock/definition'

import { syncBytes } from '../fixtures'
import { add, checkLayout, move, remove, restore, setOptions, setSize, storedLayout } from './index'
import type { LayoutWidget, Slot } from './types'

const room = () => true
const isDrawable = (widget: LayoutWidget): widget is Exclude<LayoutWidget, { kind: 'malformed' }> =>
  widget.kind !== 'malformed'

const slotOrder: Record<string, Slot[]> = {
  bookmarks: [
    'top-left',
    'top-centre',
    'middle-left',
    'top-right',
    'middle-centre',
    'bottom-left',
    'middle-right',
    'bottom-centre',
    'bottom-right',
  ],
  clock: [
    'middle-centre',
    'top-centre',
    'middle-left',
    'middle-right',
    'bottom-centre',
    'top-left',
    'top-right',
    'bottom-left',
    'bottom-right',
  ],
  'quick-dial': [
    'bottom-centre',
    'middle-centre',
    'bottom-left',
    'bottom-right',
    'top-centre',
    'middle-left',
    'middle-right',
    'top-left',
    'top-right',
  ],
  weather: [
    'top-right',
    'top-centre',
    'middle-right',
    'top-left',
    'middle-centre',
    'bottom-right',
    'middle-left',
    'bottom-centre',
    'bottom-left',
  ],
}

describe('Slot operations', () => {
  it.each(Object.entries(slotOrder))(
    'checks fallback Slots from the %s home in reading order',
    (type, expected) => {
      const seen: Slot[] = []
      const registry = type === 'quick-dial' ? () => clockDefinition : undefined
      const result = add(
        { layout: checkLayout({ v: 2, widgets: [] }) },
        type,
        (slot) => {
          seen.push(slot)
          return false
        },
        registry,
      )
      expect(result).toEqual({ ok: false, reason: 'no room anywhere' })
      expect(seen).toEqual(expected)
    },
  )

  it('keeps a changed known Widget options view in sync with stored options', () => {
    const layout = checkLayout({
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
    const result = setOptions({ layout }, 'clock000', { showDate: true })
    expect(result.ok && result.layout.widgets[0]).toMatchObject({
      kind: 'known',
      options: { showDate: true, showSeconds: false },
      placed: { options: { showDate: true, showSeconds: false } },
    })
  })

  it('stores Small and Large sizes and leaves Medium out', () => {
    const layout = checkLayout({
      v: 2,
      widgets: [{ id: 'clock000', options: {}, slot: 'middle-centre', type: 'clock' }],
    })
    const small = setSize({ layout }, 'clock000', 'S')
    expect(small.ok && storedLayout(small.layout).widgets[0]).toHaveProperty('size', 'S')
    if (!small.ok) return
    const large = setSize({ layout: small.layout }, 'clock000', 'L')
    expect(large.ok && storedLayout(large.layout).widgets[0]).toHaveProperty('size', 'L')
    if (!large.ok) return
    const medium = setSize({ layout: large.layout }, 'clock000', 'M')
    expect(medium.ok && storedLayout(medium.layout).widgets[0]).not.toHaveProperty('size')
  })

  it('leaves the Layout unchanged when the removed Widget id has reappeared', () => {
    const widget = { id: 'clock000', options: {}, slot: 'middle-centre' as const, type: 'clock' }
    const source = checkLayout({ v: 2, widgets: [widget] })
    const taken = remove({ layout: source }, widget.id)
    if (!taken.ok) return
    const synced = checkLayout({ v: 2, widgets: [widget] })
    const restored = restore({ layout: synced }, taken.removed, room)
    expect(restored.ok && restored.layout).toBe(synced)
  })

  it('keeps bottom Slot order on add, move and restore', () => {
    const empty = checkLayout({ v: 2, widgets: [] })
    const registry = (type: string) => (type === 'quick-dial' ? clockDefinition : undefined)
    const first = add({ layout: empty }, 'quick-dial', room, registry)
    if (!first.ok) return
    const second = add({ layout: first.layout }, 'quick-dial', room, registry)
    if (!second.ok) return
    const a = first.id
    const b = second.id
    expect(
      second.layout.widgets.filter((w) => w.kind !== 'malformed').map((w) => w.placed.id),
    ).toEqual([a, b])
    const bottom = move({ layout: second.layout }, a, 'bottom-centre', 1, room)
    expect(
      bottom.ok &&
        bottom.layout.widgets
          .filter(isDrawable)
          .filter((w) => w.placed.slot === 'bottom-centre')
          .map((w) => w.placed.id),
    ).toEqual([b, a])
    if (!bottom.ok) return
    const removed = remove({ layout: bottom.layout }, b)
    if (!removed.ok) return
    const restored = restore({ layout: removed.layout }, removed.removed, room)
    expect(
      restored.ok &&
        restored.layout.widgets
          .filter(isDrawable)
          .filter((w) => w.placed.slot === 'bottom-centre')
          .map((w) => w.placed.id),
    ).toEqual([b, a])
  })

  it('preserves malformed entries byte for byte through each operation', () => {
    const raw = {
      id: 'bad00000',
      options: { x: 1 },
      slot: 'unknown',
      type: 'future',
      unknown: 'kept',
    }
    const layout = checkLayout({
      v: 2,
      widgets: [
        {
          id: 'clock000',
          options: { showDate: false, showSeconds: false },
          slot: 'top-left',
          type: 'clock',
        },
        raw,
        { id: 'other000', options: {}, slot: 'top-left', type: 'future' },
      ],
    })
    const original = JSON.stringify(raw)
    const removed = remove({ layout }, 'other000')
    const restoreToken = {
      index: 1,
      widget: { id: 'again000', options: {}, slot: 'top-left' as const, type: 'future' },
    }
    const added = add({ layout }, 'clock', room)
    const cases = [
      added,
      move({ layout }, 'other000', 'top-right', 0, room),
      removed,
      restore({ layout }, restoreToken, room),
      setSize({ layout }, 'clock000', 'L'),
      setOptions({ layout }, 'clock000', { showDate: true }),
    ]
    for (const result of cases) {
      expect(
        result.ok && JSON.stringify(result.layout.widgets.find((w) => w.kind === 'malformed')?.raw),
      ).toBe(original)
    }
    expect(syncBytes('layout', storedLayout(layout))).toBeGreaterThan(0)
  })

  it('refuses every operation on version 3', () => {
    const layout = checkLayout({
      v: 3,
      widgets: [{ id: 'clock000', options: {}, slot: 'top-left', type: 'clock' }],
    })
    const token = {
      index: 0,
      widget: { id: 'undo0000', options: {}, slot: 'top-left' as const, type: 'clock' },
    }
    expect(add({ layout }, 'clock', room)).toEqual({ ok: false, reason: 'read only' })
    expect(move({ layout }, 'clock000', 'top-right', 0, room)).toEqual({
      ok: false,
      reason: 'read only',
    })
    expect(remove({ layout }, 'clock000')).toEqual({ ok: false, reason: 'read only' })
    expect(restore({ layout }, token, room)).toEqual({ ok: false, reason: 'read only' })
    expect(setSize({ layout }, 'clock000', 'L')).toEqual({ ok: false, reason: 'read only' })
    expect(setOptions({ layout }, 'clock000', { showDate: true })).toEqual({
      ok: false,
      reason: 'read only',
    })
  })

  it('uses waiting options once, then starts the next Widget from defaults', () => {
    const waiting = checkLayout({
      v: 2,
      waiting: { clock: { showDate: true, showSeconds: true } },
      widgets: [],
    })
    const first = add({ layout: waiting }, 'clock', room)
    if (!first.ok) return
    const second = add({ layout: first.layout }, 'clock', room)
    expect(first.layout.waiting).toBeUndefined()
    expect(first.layout.widgets[0]).toMatchObject({
      placed: { options: { showDate: true, showSeconds: true } },
    })
    expect(second.ok && second.layout.widgets[1]).toMatchObject({
      placed: { options: { showDate: false, showSeconds: false } },
    })
  })

  it('counts unknown Widgets toward the limit and preserves them', () => {
    const widgets = Array.from({ length: 7 }, (_, index) => ({
      id: `unknown${index}`,
      options: {},
      slot: 'top-left',
      type: 'from-newer',
    }))
    const seven = checkLayout({ v: 2, widgets })
    const eighth = add({ layout: seven }, 'clock', room)
    expect(eighth.ok && eighth.layout.widgets.filter((w) => w.kind !== 'malformed')).toHaveLength(8)
    expect(eighth.ok && storedLayout(eighth.layout).widgets[0]).toMatchObject({
      type: 'from-newer',
    })
    expect(
      add(
        {
          layout: checkLayout({
            v: 2,
            widgets: [
              ...widgets,
              { id: 'unknown7', options: {}, slot: 'top-left', type: 'from-newer' },
            ],
          }),
        },
        'clock',
        room,
      ),
    ).toEqual({ ok: false, reason: 'at limit' })
  })

  it('reports no room separately and reports the limit at eight drawable Widgets', () => {
    expect(add({ layout: checkLayout({ v: 2, widgets: [] }) }, 'clock', () => false)).toEqual({
      ok: false,
      reason: 'no room anywhere',
    })
    const full = checkLayout({
      v: 2,
      widgets: Array.from({ length: 8 }, (_, index) => ({
        id: `full000${index}`,
        options: {},
        slot: 'top-left',
        type: 'future',
      })),
    })
    expect(add({ layout: full }, 'clock', room)).toEqual({ ok: false, reason: 'at limit' })
  })

  it('adds for an account that pays until the Layout leaves no reserve, whatever its count', () => {
    const limit = { kind: 'fit' } as const
    let layout = checkLayout({ v: 2, widgets: [] })
    let result = add({ layout, limit }, 'quick-dial', room)
    // Bounded, as without the rule it would never end.
    while (result.ok && layout.widgets.length < 500) {
      layout = result.layout
      result = add({ layout, limit }, 'quick-dial', room)
    }
    expect(result).toEqual({ ok: false, reason: 'layout full' })
    expect(layout.widgets.length).toBeGreaterThan(30)
    expect(syncBytes('layout', storedLayout(layout))).toBeLessThanOrEqual(7168)
    // The reserve is there for changes of what is on the page, and Undo.
    const { id } = (layout.widgets[0] as { placed: { id: string } }).placed
    expect(remove({ layout, limit }, id).ok).toBe(true)
    // The same page, once the plan has ended: it stays whole, and only adding stops.
    expect(checkLayout(storedLayout(layout)).widgets).toHaveLength(layout.widgets.length)
    expect(add({ layout }, 'clock', room)).toEqual({ ok: false, reason: 'at limit' })
  })

  it('says no room, and not a full Layout, when it is a Slot that lacks it', () => {
    const layout = checkLayout({ v: 2, widgets: [] })
    expect(add({ layout, limit: { kind: 'fit' } }, 'clock', () => false)).toEqual({
      ok: false,
      reason: 'no room anywhere',
    })
  })

  it('allows a move inside a full Slot, refuses a full different Slot, and returns itself for no change', () => {
    const layout = checkLayout({
      v: 2,
      widgets: [
        { id: 'first000', options: {}, slot: 'top-left', type: 'future' },
        { id: 'second00', options: {}, slot: 'top-left', type: 'future' },
      ],
    })
    expect(move({ layout }, 'first000', 'top-left', 1, () => false).ok).toBe(true)
    expect(move({ layout }, 'first000', 'top-right', 0, () => false)).toEqual({
      ok: false,
      reason: 'full',
    })
    const unchanged = move({ layout }, 'first000', 'top-left', 0, room)
    expect(unchanged.ok && unchanged.layout).toBe(layout)
  })

  it('restores at the end of the nearest Slot with room, even after the Layout reached the limit', () => {
    const removed = {
      index: 0,
      widget: { id: 'undo0000', options: {}, slot: 'middle-centre' as const, type: 'future' },
    }
    const full = checkLayout({
      v: 2,
      widgets: Array.from({ length: 8 }, (_, index) => ({
        id: `room000${index}`,
        options: {},
        slot: index < 2 ? 'top-centre' : 'top-left',
        type: 'future',
      })),
    })
    const restored = restore({ layout: full }, removed, (slot) => slot === 'top-centre')
    expect(
      restored.ok && restored.layout.widgets.filter((w) => w.kind !== 'malformed'),
    ).toHaveLength(9)
    expect(
      restored.ok &&
        restored.layout.widgets
          .filter(isDrawable)
          .filter((w) => w.placed.slot === 'top-centre')
          .map((w) => w.placed.id),
    ).toEqual(['room0000', 'room0001', 'undo0000'])
  })

  it('keeps eight long Quick dial records under the sync item limit with a 1 KB margin', () => {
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
    expect(syncBytes('layout', storedLayout(layout))).toBeLessThanOrEqual(8192 - 1024)
  })
})
