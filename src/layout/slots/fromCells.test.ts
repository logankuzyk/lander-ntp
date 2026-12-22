import { describe, expect, it } from 'vitest'

import { fromCells, storedLayout } from './index'

describe('fromCells', () => {
  it('treats an unversioned cell Layout as version 1 and converts its Widget', () => {
    const converted = storedLayout(
      fromCells({
        widgets: [
          {
            col: 5,
            h: 2,
            id: 'clock000',
            options: { showDate: true },
            row: 4,
            type: 'clock',
            w: 4,
          },
        ],
      }),
    )
    expect(converted.widgets[0]).toMatchObject({
      id: 'clock000',
      options: { showDate: true },
      slot: 'middle-centre',
      type: 'clock',
    })
  })

  it.each([
    ['x at first third goes right', 4, 3, 'middle-centre'],
    ['x at second third goes right', 8, 3, 'middle-right'],
    ['y immediately above first third stays top', 1, 2.5, 'top-left'],
    ['y immediately below first third goes middle', 1, 3, 'middle-left'],
    ['y immediately above second third stays middle', 1, 5, 'middle-left'],
    ['y immediately below second third goes bottom', 1, 5.5, 'bottom-left'],
  ])('%s', (_name, xCentre, yCentre, expected) => {
    const col = xCentre === 4 ? 4 : xCentre === 8 ? 8 : 1
    const w = xCentre === 4 || xCentre === 8 ? 2 : 1
    const row = yCentre === 2.5 || yCentre === 3 ? 3 : yCentre === 5 ? 5 : 6
    const h = yCentre === 2.5 || yCentre === 5.5 ? 1 : 2
    const converted = storedLayout(
      fromCells({
        v: 1,
        widgets: [{ col, h, id: 'boundary', options: {}, row, type: 'future', w }],
      }),
    )
    expect(converted.widgets[0]?.slot).toBe(expected)
  })

  it('orders each bottom Slot from its lowest Widget upward, with row ties left to right', () => {
    const converted = storedLayout(
      fromCells({
        v: 1,
        widgets: [
          { col: 4, h: 1, id: 'upper00', options: {}, row: 6, type: 'future', w: 1 },
          { col: 3, h: 1, id: 'lowerR0', options: {}, row: 7, type: 'future', w: 1 },
          { col: 1, h: 1, id: 'lowerL0', options: {}, row: 7, type: 'future', w: 1 },
        ],
      }),
    )
    expect(converted.widgets.map((widget) => widget.id)).toEqual(['lowerL0', 'lowerR0', 'upper00'])
  })

  it('keeps malformed v1 entries byte for byte', () => {
    const raw = {
      col: 0,
      h: 1,
      id: 'broken00',
      options: { future: 'kept' },
      row: 2,
      type: 'future',
      w: 1,
    }
    const converted = storedLayout(fromCells({ v: 1, widgets: [raw] }))
    expect(JSON.stringify(converted.widgets[0])).toBe(JSON.stringify(raw))
  })
})
