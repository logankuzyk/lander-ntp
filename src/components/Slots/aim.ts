import type { ArrangedItem } from '@/layout/arrange'
import { type Slot, SLOTS } from '@/layout/slots'

type Point = { x: number; y: number }

const third = (at: number, length: number) =>
  Math.min(2, Math.max(0, Math.floor((3 * at) / length)))

/**
 * The Slot a point on the page aims at: the page in nine equal areas, whatever the stacks look
 * like, so that an empty Slot is as easy to hit as a full one.
 */
export function slotAt({ x, y }: Point, content: { height: number; width: number }): Slot {
  return SLOTS[third(y, content.height) * 3 + third(x, content.width)]!
}

/**
 * Where in a Slot's stack a Widget let go at a point goes: after every Widget whose middle the
 * point is past, counting from the Slot's edge. `items` are the others in the stack, as they are
 * drawn now. One that has made way has gone further from the point, so the gap that opens for the
 * Widget never moves the point to the other side of what it was measured against.
 */
export function indexAt({ x, y }: Point, slot: Slot, items: readonly ArrangedItem[]): number {
  const fromBottom = slot.startsWith('bottom-')
  return items.filter(({ box, quickDial }) => {
    // Quick dials in a middle column are side by side in lines.
    const inLine = quickDial && slot.endsWith('-centre') && y >= box.y && y < box.y + box.height
    if (inLine) return x > box.x + box.width / 2
    const middle = box.y + box.height / 2
    return fromBottom ? y < middle : y > middle
  }).length
}
