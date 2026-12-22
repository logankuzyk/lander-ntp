import type { PlacedWidget, Slot } from '@/layout/slots'

type Size = { height: number; width: number }

/**
 * In rem. Temporary: the box the Bookmarks fill, which is their Medium cells at 1440 by 900, until
 * they are sized by their own content.
 */
export const FIXED_REM: Record<string, Size> = {
  bookmarks: { height: 25.5, width: 14.5 },
}

/** The Clock's digits, as the styles size them: half as big in any Slot but the middle one. */
const clockDigits = (slot: Slot) =>
  Math.min(144, Math.max(64, window.innerWidth * 0.16)) * (slot === 'middle-centre' ? 1 : 0.5)

export const SCALE = { L: 1.33, M: 1, S: 0.75 } as const

/** Each look of the Date, with the longest words in it. */
const DATE_SIZE: Record<string, Size> = {
  card: { height: 126, width: 190 },
  line: { height: 37, width: 480 },
  month: { height: 260, width: 260 },
  week: { height: 70, width: 330 },
}

function mediumSize({ options, slot, type }: PlacedWidget): Size {
  const fixed = FIXED_REM[type]
  if (fixed) return { height: fixed.height * 16, width: fixed.width * 16 }
  const digits = clockDigits(slot)
  switch (type) {
    case 'analog-clock':
      return { height: digits * 1.05, width: digits * 1.05 }
    case 'clock':
      return {
        height: digits * 1.05 + (options.showDate ? 32 : 0),
        width: digits * (options.showSeconds ? 5 : 3.2),
      }
    case 'date':
      return DATE_SIZE[String(options.look)] ?? DATE_SIZE.line!
    default:
      return { height: 176, width: 208 }
  }
}

/**
 * How big a Widget is likely to be, in pixels, before it has been drawn: what the Add menu asks a
 * Slot for. A little generous, so that adding one does not make the page shrink.
 */
export function naturalSize(placed: PlacedWidget): Size {
  const { height, width } = mediumSize(placed)
  const scale = SCALE[placed.size ?? 'M']
  return { height: height * scale, width: width * scale }
}
