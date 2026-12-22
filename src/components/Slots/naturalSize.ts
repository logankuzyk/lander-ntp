import type { PlacedWidget, Slot } from '@/layout/slots'

type Size = { height: number; width: number }

/**
 * In rem. Temporary: the boxes the Date and the Bookmarks fill, which are their Medium cells at 1440 by 900, until each sizes itself by its own content.
 */
export const FIXED_REM: Record<string, Size> = {
  bookmarks: { height: 25.5, width: 14.5 },
  date: { height: 12.75, width: 29 },
}

/** The Clock's digits, as the styles size them: half as big in any Slot but the middle one. */
const clockDigits = (slot: Slot) =>
  Math.min(144, Math.max(64, window.innerWidth * 0.16)) * (slot === 'middle-centre' ? 1 : 0.5)

export const SCALE = { L: 1.33, M: 1, S: 0.75 } as const

/**
 * How big a Widget is likely to be, in pixels, before it has been drawn: what the Add menu asks a
 * Slot for. A little generous, so that adding one does not make the page shrink.
 */
export function naturalSize({ options, size, slot, type }: PlacedWidget): Size {
  const fixed = FIXED_REM[type]
  const digits = clockDigits(slot)
  const medium = fixed
    ? { height: fixed.height * 16, width: fixed.width * 16 }
    : type === 'clock'
      ? {
          height: digits * 1.05 + (options.showDate ? 32 : 0),
          width: digits * (options.showSeconds ? 5 : 3.2),
        }
      : type === 'analog-clock'
        ? { height: digits * 1.05, width: digits * 1.05 }
        : { height: 176, width: 208 }
  const scale = SCALE[size ?? 'M']
  return { height: medium.height * scale, width: medium.width * scale }
}
