import type { PlacedWidget, Slot } from '@/layout/slots'

type Size = { height: number; width: number }

/** The Clock's digits, as the styles size them: half as big in any Slot but the middle one. */
const clockDigits = (slot: Slot) =>
  Math.min(144, Math.max(64, window.innerWidth * 0.16)) * (slot === 'middle-centre' ? 1 : 0.5)

/**
 * The Date as it was measured, with the longest words its options allow in English and in the widest
 * of the fonts (Geist Mono).
 */
function dateSize({ format, look, showYear }: Record<string, unknown>): Size {
  switch (look) {
    case 'card':
      return { height: 124, width: 150 }
    case 'month':
      return { height: 248, width: 252 }
    case 'week':
      return { height: 62, width: 312 }
    default:
      return { height: 38, width: (format === 'long' ? 445 : 215) + (showYear ? 116 : 0) }
  }
}

function mediumSize({ options, slot, type }: PlacedWidget): Size {
  const digits = clockDigits(slot)
  switch (type) {
    case 'analog-clock':
      return { height: digits * 1.05, width: digits * 1.05 }
    case 'bookmarks':
      // A full column of eight, or two: how many sites there are is not known yet.
      return {
        height: 230,
        width: options.atMost === undefined || options.atMost === '8' ? 210 : 440,
      }
    case 'clock':
      return {
        height: digits * 1.05 + (options.showDate ? 32 : 0),
        width: digits * (options.showSeconds ? 5 : 3.2),
      }
    case 'date':
      return dateSize(options)
    case 'quick-dial':
      return { height: slot.endsWith('-centre') ? 84 : 65, width: 140 }
    default:
      return { height: 176, width: 208 }
  }
}

// Setup buttons use fixed type at every Size. Allow for the widest label in Geist Mono,
// including Firefox's "Allow sending your place". Round up from the measured border box.
const setupWidths = new Map([
  ['bookmarks', 245],
  ['quick-dial', 144],
  ['weather', 237],
])

/**
 * How big a Widget is likely to be, in pixels, before it has been drawn: what the Add menu asks a
 * Slot for. A little generous, so that adding one does not make the page shrink.
 */
export function naturalSize(placed: PlacedWidget, scale = 1): Size {
  const { height, width } = mediumSize(placed)

  const setupWidth = setupWidths.get(placed.type)
  return {
    height: Math.max(height * scale, setupWidth ? 66 : 0),
    width: Math.max(width * scale, setupWidth ?? 0),
  }
}
