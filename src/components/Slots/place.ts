import { type ArrangeInput, type ArrangeItem, fits } from '@/layout/arrange'
import { type Layout, type Slot, SLOTS } from '@/layout/slots'
import { drawable } from '@/layout/slots/readingOrder'

/** Where a Widget is: its Slot, and how many Widgets are between it and the Slot's edge. */
export type Place = { index: number; slot: Slot }

/** Whether a Slot can take the Widget being moved, at an index in its stack. */
export type CanTake = (slot: Slot, index?: number) => boolean

export function placeOf(layout: Layout, id: string): Place | null {
  const slot = drawable(layout).find(({ placed }) => placed.id === id)?.placed.slot
  if (!slot) return null
  const stack = drawable(layout).filter(({ placed }) => placed.slot === slot)
  return { index: stack.findIndex(({ placed }) => placed.id === id), slot }
}

/**
 * Whether a Slot has room for the Widget at `from`: nothing on the page has to get smaller for it
 * (see `fits`), at the size it would have there (`sizeIn`). The Slot it came from always has.
 */
export const canTake =
  (input: ArrangeInput, from: Place, sizeIn: (slot: Slot) => ArrangeItem | undefined): CanTake =>
  (slot, index = input.stacks[slot]?.length ?? 0) => {
    if (slot === from.slot) return true
    const item = sizeIn(slot)
    return item !== undefined && fits(input.stacks, input.page, { from, index, item, slot })
  }

/** How many Widgets a Slot has beside this one. */
export const othersIn = (layout: Layout, id: string, slot: Slot) =>
  drawable(layout).filter(({ placed }) => placed.slot === slot && placed.id !== id).length

/** How far down a stack a place is, from 1 at the top, though a bottom Slot counts from its foot. */
export function fromTop(layout: Layout, id: string, { index, slot }: Place) {
  const count = othersIn(layout, id, slot) + 1
  return { at: slot.startsWith('bottom-') ? count - index : index + 1, count }
}

/** Every place a Widget can have in a column, from the top of the page down. */
function placesDown(layout: Layout, id: string, column: number): Place[] {
  return [0, 3, 6].flatMap((row) => {
    const slot = SLOTS[row + column]!
    const places = Array.from({ length: othersIn(layout, id, slot) + 1 }, (_, index) => ({
      index,
      slot,
    }))
    return slot.startsWith('bottom-') ? places.reverse() : places
  })
}

export type Step = 'down' | 'left' | 'right' | 'up'

/**
 * Where a key takes a Widget from a place: up and down go over every place in the column, one at
 * a time, and left and right to the same place in the next column, or the last one there is in a
 * shorter stack. A Slot with no room is passed over. Null at the edge of the page.
 */
export function stepFrom(
  layout: Layout,
  id: string,
  from: Place,
  step: Step,
  takes: CanTake,
): Place | null {
  const at = SLOTS.indexOf(from.slot)
  const column = at % 3
  if (step === 'up' || step === 'down') {
    const places = placesDown(layout, id, column)
    const now = places.findIndex(({ index, slot }) => slot === from.slot && index === from.index)
    const ahead = step === 'down' ? places.slice(now + 1) : places.slice(0, now).reverse()
    return ahead.find(({ index, slot }) => takes(slot, index)) ?? null
  }
  const columns = step === 'left' ? [column - 1, column - 2] : [column + 1, column + 2]
  for (const next of columns) {
    if (next < 0 || next > 2) continue
    const slot = SLOTS[at - column + next]!
    const index = Math.min(from.index, othersIn(layout, id, slot))
    if (takes(slot, index)) return { index, slot }
  }
  return null
}
