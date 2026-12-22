import type { Slot } from './types'

/** What a Slot is called, to read and to hear: "Top left", and plainly "Centre" for the middle one. */
export function slotName(slot: Slot): string {
  const name = slot === 'middle-centre' ? 'centre' : slot.replace('-', ' ')
  return `${name[0]!.toUpperCase()}${name.slice(1)}`
}
