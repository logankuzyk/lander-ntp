import { describe, expect, it } from 'vitest'

import { add, checkLayout } from './index'

describe('checkLayout', () => {
  it('keeps unknown fields and types and checks known Widget options for drawing', () => {
    const raw = {
      futureField: { kept: true },
      v: 2,
      widgets: [
        {
          id: 'clock000',
          options: { newer: 1, showDate: true },
          slot: 'middle-centre',
          type: 'clock',
        },
        { futureField: 2, id: 'future00', options: {}, slot: 'top-left', type: 'future' },
      ],
    }
    const layout = checkLayout(raw)
    expect(layout.extra).toEqual({ futureField: { kept: true } })
    expect(layout.widgets.map((widget) => widget.kind)).toEqual(['known', 'unknown'])
    expect(layout.widgets[0]).toMatchObject({ options: { newer: 1, showDate: true } })
    expect(layout.widgets[1]).toMatchObject({ placed: raw.widgets[1] })
  })

  it('keeps malformed entries for unknown Slots, bad sizes, and duplicate ids', () => {
    const layout = checkLayout({
      v: 2,
      widgets: [
        { id: 'badslot0', options: {}, slot: 'centre', type: 'clock' },
        { id: 'badsize0', options: {}, size: 'XL', slot: 'middle-centre', type: 'clock' },
        { id: 'same0000', options: {}, slot: 'top-left', type: 'future' },
        { id: 'same0000', options: {}, slot: 'top-right', type: 'future' },
      ],
    })
    expect(layout.widgets.map((widget) => widget.kind)).toEqual([
      'malformed',
      'malformed',
      'unknown',
      'malformed',
    ])
  })

  it.each(['future', 0, 2.5])('keeps invalid version %s read-only', (v) => {
    const layout = checkLayout({ v, widgets: [] })
    expect(layout.readOnly).toBe(true)
    expect(add({ layout }, 'clock', () => true)).toEqual({ ok: false, reason: 'read only' })
  })

  it('keeps a version 3 Layout read-only', () => {
    expect(checkLayout({ v: 3, widgets: [] }).readOnly).toBe(true)
  })
})
