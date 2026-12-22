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
  it('is Medium unless the Widget says, and three quarters or a third more of it if it does', () => {
    const { height, width } = naturalSize(widget('weather'))
    expect(naturalSize(widget('weather', { size: 'S' }))).toEqual({
      height: height * 0.75,
      width: width * 0.75,
    })
    expect(naturalSize(widget('weather', { size: 'L' }))).toEqual({
      height: height * 1.33,
      width: width * 1.33,
    })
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
