import { useCallback, useState } from 'preact/hooks'

import { type ArrangeInput, fits } from '@/layout/arrange'
import type { Layout } from '@/layout/slots'
import type { HasRoom } from '@/layout/slots/ops'

import { naturalSize } from './naturalSize'
import { type CanTake, placeOf } from './place'
import type { RoomFor } from './Slots'

const NOWHERE: CanTake = () => false

/**
 * Whether a Slot has room, from the stacks as `Slots` last measured them: for a new Widget
 * (`hasRoom`), and for one that is on the page and would move (`roomToMove`). Each is of one
 * measurement: it is a new function when something on the page has changed size, so that an open
 * menu says what there is room for now.
 */
export function useSlotRoom(size = 1) {
  const [measured, setMeasured] = useState<{ input: ArrangeInput; roomFor: RoomFor } | null>(null)
  const onMeasure = useCallback((input: ArrangeInput, roomFor: RoomFor) => {
    setMeasured((was) =>
      was && JSON.stringify(was.input) === JSON.stringify(input) ? was : { input, roomFor },
    )
  }, [])
  const hasRoom: HasRoom = useCallback(
    (slot, widget) => {
      if (!measured) return false
      const { page, stacks } = measured.input
      return fits(stacks, page, {
        index: stacks[slot]?.length ?? 0,
        item: { ...naturalSize(widget, size), quickDial: widget.type === 'quick-dial' },
        slot,
      })
    },
    [measured, size],
  )
  const roomToMove = useCallback(
    (layout: Layout, id: string): CanTake => {
      const from = placeOf(layout, id)
      return measured && from ? measured.roomFor(layout, from) : NOWHERE
    },
    [measured],
  )
  return { hasRoom, onMeasure, roomToMove }
}
