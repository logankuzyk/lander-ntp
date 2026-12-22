import { useCallback, useState } from 'preact/hooks'

import { type ArrangeInput, fits } from '@/layout/arrange'
import type { HasRoom } from '@/layout/slots/ops'

import { naturalSize } from './naturalSize'

/**
 * Whether a Slot has room, from the stacks as `Slots` last measured them. A `hasRoom` is of one
 * measurement: it is a new function when something on the page has changed size, so that an open
 * Add menu says what there is room for now.
 */
export function useSlotRoom() {
  const [measured, setMeasured] = useState<ArrangeInput | null>(null)
  const onMeasure = useCallback((input: ArrangeInput) => {
    setMeasured((was) => (JSON.stringify(was) === JSON.stringify(input) ? was : input))
  }, [])
  const hasRoom: HasRoom = useCallback(
    (slot, widget) => {
      if (!measured) return false
      const { page, stacks } = measured
      return fits(stacks, page, {
        index: stacks[slot]?.length ?? 0,
        item: { ...naturalSize(widget), quickDial: widget.type === 'quick-dial' },
        slot,
      })
    },
    [measured],
  )
  return { hasRoom, onMeasure }
}
