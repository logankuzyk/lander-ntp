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
  return items.filter(({ box, quickDial }, index) => {
    if (quickDial && slot.endsWith('-centre')) {
      // Quick dials in a middle column are side by side in lines, read as text is.
      const { bottom, top } = rowAround(items, index)
      if (y >= top && y < bottom) {
        const isInLine = y >= box.y && y < box.y + box.height
        return isInLine ? x > box.x + box.width / 2 : y >= box.y + box.height
      }
    }
    const middle = box.y + box.height / 2
    return fromBottom ? y < middle : y > middle
  }).length
}

/** From the top to the bottom of the row a Quick dial is in, which may be several lines. */
function rowAround(items: readonly ArrangedItem[], index: number) {
  let first = index
  let last = index
  while (items[first - 1]?.quickDial) first--
  while (items[last + 1]?.quickDial) last++
  const boxes = items.slice(first, last + 1).map(({ box }) => box)
  return {
    bottom: Math.max(...boxes.map(({ height, y }) => y + height)),
    top: Math.min(...boxes.map(({ y }) => y)),
  }
}
