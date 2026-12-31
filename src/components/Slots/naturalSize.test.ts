import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PlacedWidget } from '@/layout/slots'

import { naturalSize } from './naturalSize'

beforeEach(() => void vi.stubGlobal('innerWidth', 1440))
afterEach(() => void vi.unstubAllGlobals())

const widget = (type: string, more: Partial<PlacedWidget> = {}): PlacedWidget => ({
  id: 'a',
  options: {},
  slot: 'top-left',
  type,
  ...more,
})

describe('naturalSize', () => {
  it('uses page Size even when the stored Widget says otherwise', () => {
    const { height, width } = naturalSize(widget('date'))
    expect(naturalSize(widget('date', { size: 'L' }), 0.75)).toEqual({
      height: height * 0.75,
      width: width * 0.75,
    })
    expect(naturalSize(widget('date', { size: 'S' }), 1.33)).toEqual({
      height: height * 1.33,
      width: width * 1.33,
    })
  })

  it('has the clocks half as big in any Slot but the middle one, and nothing else', () => {
    const middle = naturalSize(widget('clock', { slot: 'middle-centre' }))
    expect(naturalSize(widget('clock', { slot: 'top-centre' }))).toEqual({
      height: middle.height / 2,
      width: middle.width / 2,
    })
    // As tall as the Clock's time.
    expect(naturalSize(widget('analog-clock', { slot: 'middle-centre' })).height).toBeCloseTo(151.2)
    expect(naturalSize(widget('analog-clock', { slot: 'top-left' })).height).toBeCloseTo(75.6)
    expect(naturalSize(widget('date', { slot: 'middle-centre' }))).toEqual(
      naturalSize(widget('date')),
    )
  })

  it.each([
    ['quick-dial', 143],
    ['bookmarks', 244],
    ['weather', 236],
  ] as const)('reserves the unscaled %s setup button even at Small', (type, width) => {
    for (const scale of [0.75, 1, 1.33]) {
      const size = naturalSize(widget(type), scale)
      expect(size.height).toBeGreaterThanOrEqual(65)
      expect(size.width).toBeGreaterThanOrEqual(width)
    }
  })
  it('has Bookmarks a column wide until they may show more than eight', () => {
    const width = (atMost?: string) =>
      naturalSize(widget('bookmarks', { options: atMost ? { atMost } : {} })).width
    expect(width('8')).toBe(width())
    expect(width('16')).toBeGreaterThan(width('8'))
    expect(width('all')).toBe(width('16'))
  })

  it('has a Date as big as its look, and a line as long as what is on it', () => {
    const size = (options: Record<string, unknown>) => naturalSize(widget('date', { options }))
    expect(size({})).toEqual(size({ look: 'line' }))
    expect(size({ look: 'month' }).height).toBeGreaterThan(size({ look: 'card' }).height)
    expect(size({ look: 'week' }).width).toBeGreaterThan(size({ look: 'month' }).width)
    expect(size({ format: 'long' }).width).toBeGreaterThan(size({}).width)
    expect(size({ showYear: true }).width).toBeGreaterThan(size({}).width)
    // As wide as it is in Geist Mono: a character is 0.6 of its 32 pixels.
    const mono = (text: string) => text.length * 0.6 * 32
    expect(size({}).width).toBeGreaterThan(mono('Wed, Sep 30'))
    expect(size({ format: 'long', showYear: true }).width).toBeGreaterThan(
      mono('Wednesday, September 30, 2026'),
    )
  })

  it('has a Clock as wide as its digits, which follow the window up to 144 pixels', () => {
    const plain = naturalSize(widget('clock'))
    expect(naturalSize(widget('clock', { options: { showSeconds: true } })).width).toBeGreaterThan(
      plain.width,
    )
    expect(naturalSize(widget('clock', { options: { showDate: true } })).height).toBeGreaterThan(
      plain.height,
    )
    vi.stubGlobal('innerWidth', 500)
    expect(naturalSize(widget('clock')).width).toBeLessThan(plain.width)
    vi.stubGlobal('innerWidth', 3000)
    expect(naturalSize(widget('clock'))).toEqual(plain)
  })
})
