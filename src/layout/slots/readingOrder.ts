import { type Layout, type LayoutWidget, type Slot, SLOTS } from './types'

export type DrawableWidget = Exclude<LayoutWidget, { kind: 'malformed' }>

/** The Widgets the page draws, in stored order. */
export const drawable = (layout: Layout): DrawableWidget[] =>
  layout.widgets.filter((widget) => widget.kind !== 'malformed')

/**
 * A stack as the eye goes over it, from the top down, given as it is stored: from the Slot's edge. A
 * bottom Slot's first Widget is on the bottom edge, so it is the last to be read. Neighbouring Quick
 * dials in a middle column are one row, which is read from the left wherever it is.
 */
export function asSeen<T extends { placed: { type: string } }>(
  slot: Slot,
  stack: readonly T[],
): T[] {
  if (!slot.startsWith('bottom-')) return [...stack]
  const isRow = slot === 'bottom-centre'
  const units: T[][] = []
  for (const widget of stack) {
    const last = units.at(-1)
    const joins = isRow && [widget, last?.[0]].every((one) => one?.placed.type === 'quick-dial')
    if (last && joins) last.push(widget)
    else units.push([widget])
  }
  return units.reverse().flat()
}

/** The Widgets as the eye goes over them: Slot by Slot, each from the top down. */
export function readingOrder(layout: Layout): DrawableWidget[] {
  return SLOTS.flatMap((slot) =>
    asSeen(
      slot,
      drawable(layout).filter(({ placed }) => placed.slot === slot),
    ),
  )
}

/** The Widget after this one in reading order: where focus goes when it is removed. */
export function nextInReadingOrder(layout: Layout, id: string): string | null {
  const widgets = readingOrder(layout)
  const index = widgets.findIndex(({ placed }) => placed.id === id)
  return index < 0 ? null : (widgets[index + 1]?.placed.id ?? null)
}
