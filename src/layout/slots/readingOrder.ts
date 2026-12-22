import { type Layout, type LayoutWidget, SLOTS } from './types'

export type DrawableWidget = Exclude<LayoutWidget, { kind: 'malformed' }>

/** The Widgets the page draws, in stored order. */
export const drawable = (layout: Layout): DrawableWidget[] =>
  layout.widgets.filter((widget) => widget.kind !== 'malformed')

/** The Widgets as the eye goes over them: Slot by Slot, each from the top down. */
export function readingOrder(layout: Layout): DrawableWidget[] {
  return SLOTS.flatMap((slot) => {
    const stack = drawable(layout).filter(({ placed }) => placed.slot === slot)
    return slot.startsWith('bottom-') ? stack.reverse() : stack
  })
}

/** The Widget after this one in reading order: where focus goes when it is removed. */
export function nextInReadingOrder(layout: Layout, id: string): string | null {
  const widgets = readingOrder(layout)
  const index = widgets.findIndex(({ placed }) => placed.id === id)
  return index < 0 ? null : (widgets[index + 1]?.placed.id ?? null)
}
