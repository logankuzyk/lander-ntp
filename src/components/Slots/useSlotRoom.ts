import { useCallback, useRef } from 'preact/hooks'

import { type ArrangeInput, fits } from '@/layout/arrange'
import type { HasRoom } from '@/layout/slots/ops'

import { naturalSize } from './naturalSize'

/**
 * Whether a Slot has room, from the stacks as `Slots` last measured them. It is asked when a
 * Widget is about to be placed, so a new measurement draws nothing again.
 */
export function useSlotRoom() {
  const measured = useRef<ArrangeInput | null>(null)
  const onMeasure = useCallback((input: ArrangeInput) => {
    measured.current = input
  }, [])
  const hasRoom: HasRoom = useCallback((slot, widget) => {
    if (!measured.current) return false
    const { page, stacks } = measured.current
    return fits(stacks, page, {
      index: stacks[slot]?.length ?? 0,
      item: { ...naturalSize(widget), quickDial: widget.type === 'quick-dial' },
      slot,
    })
  }, [])
  return { hasRoom, onMeasure }
}
