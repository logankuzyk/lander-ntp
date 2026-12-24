import { syncedShapes } from '@/sync/shapes'

import { checkLayout, isLayoutReadable, type Registry } from './check'
import { type Layout, type Slot, SLOTS } from './types'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isCell = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1

const slotAt = (x: number, y: number): Slot => {
  const column = Math.min(2, Math.floor(x / 4))
  const row = Math.min(2, Math.floor(y / (8 / 3)))
  return SLOTS[row * 3 + column]!
}

function converted(widget: unknown): Record<string, unknown> | null {
  if (
    !isRecord(widget) ||
    typeof widget.id !== 'string' ||
    widget.id === '' ||
    typeof widget.type !== 'string' ||
    !isRecord(widget.options) ||
    !isCell(widget.col) ||
    !isCell(widget.row) ||
    !isCell(widget.w) ||
    !isCell(widget.h)
  ) {
    return null
  }
  const { col, h, row, w } = widget
  const rest = { ...widget }
  delete rest.col
  delete rest.row
  delete rest.w
  delete rest.h
  delete rest.size
  return { ...rest, slot: slotAt(col - 1 + w / 2, row - 1 + h / 2) }
}

/** Converts the phase 3 cell Layout to Slots. Cell centres on a third boundary go right/down. */
export function fromCells(raw: unknown, registry?: Registry): Layout {
  if (!isLayoutReadable(raw)) return checkLayout(raw, registry)
  if (!isRecord(raw) || (raw.v !== undefined && raw.v !== 1) || !Array.isArray(raw.widgets))
    return checkLayout(raw, registry)
  const originalWidgets = raw.widgets as unknown[]
  const valid = originalWidgets.map(converted)
  const positioned = valid.flatMap((widget, index) =>
    widget ? [{ index, slot: widget.slot as Slot, widget }] : [],
  )
  const bySlot = new Map<Slot, typeof positioned>()
  for (const slot of SLOTS) bySlot.set(slot, [])
  for (const item of positioned) bySlot.get(item.slot)!.push(item)

  const sorted = SLOTS.flatMap((slot) => {
    const items = bySlot.get(slot)!
    const bottom = slot.startsWith('bottom-')
    return items
      .sort((a, b) => {
        const aw = originalWidgets[a.index] as { col: number; h: number; row: number }
        const bw = originalWidgets[b.index] as { col: number; h: number; row: number }
        const ay = aw.row - 1 + aw.h / 2
        const by = bw.row - 1 + bw.h / 2
        return (bottom ? by - ay : ay - by) || aw.col - bw.col || a.index - b.index
      })
      .map(({ widget }) => widget)
  })
  const malformed = valid.flatMap((widget, index) => (widget ? [] : [originalWidgets[index]]))
  return checkLayout(
    { ...raw, v: syncedShapes.layout.version, widgets: [...sorted, ...malformed] },
    registry,
  )
}
