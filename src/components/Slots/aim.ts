import type { ArrangedItem, Box } from '@/layout/arrange'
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
 *
 * `isDial` is whether the Widget is a Quick dial, which joins a row it is over or under: the row's
 * last line may have been the Widget's own, and is not there to be measured while it is held.
 * `own` is the place kept for that dial, when it is in this stack: its line is as tall as it is.
 */
export function indexAt(
  { x, y }: Point,
  slot: Slot,
  items: readonly ArrangedItem[],
  isDial = false,
  own?: Box,
): number {
  const fromBottom = slot.startsWith('bottom-')
  return items.filter(({ box, quickDial }, index) => {
    if (quickDial && slot.endsWith('-centre')) {
      // Quick dials in a middle column are side by side in lines, read as text is.
      const { bottom, top } = rowAround(items, index, isDial)
      if (y >= top && y < bottom) {
        const end = lineEnd(items, box, own)
        return y >= box.y && y < end ? x > box.x + box.width / 2 : y >= end
      }
    }
    const middle = box.y + box.height / 2
    return fromBottom ? y < middle : y > middle
  }).length
}

/** The bottom of the line a Quick dial is in: that of its tallest, as they hang from one top edge. */
const lineEnd = (items: readonly ArrangedItem[], { y }: Box, own?: Box) =>
  Math.max(
    ...[...items.filter(({ quickDial }) => quickDial).map(({ box }) => box), ...(own ? [own] : [])]
      .filter((box) => box.y === y)
      .map((box) => box.y + box.height),
  )

/**
 * From the top to the bottom of the row a Quick dial is in, which may be several lines. For a dial
 * that may join it, as far as the middle of what is over and under the row, or the page's edge.
 */
function rowAround(items: readonly ArrangedItem[], index: number, isJoinable: boolean) {
  let first = index
  let last = index
  while (items[first - 1]?.quickDial) first--
  while (items[last + 1]?.quickDial) last++
  const boxes = items.slice(first, last + 1).map(({ box }) => box)
  const bottom = Math.max(...boxes.map(({ height, y }) => y + height))
  const top = Math.min(...boxes.map(({ y }) => y))
  if (!isJoinable) return { bottom, top }
  const middles = [items[first - 1], items[last + 1]].flatMap((next) =>
    next ? [next.box.y + next.box.height / 2] : [],
  )
  return {
    bottom: Math.min(Infinity, ...middles.filter((middle) => middle >= bottom)),
    top: Math.max(-Infinity, ...middles.filter((middle) => middle < top)),
  }
}
