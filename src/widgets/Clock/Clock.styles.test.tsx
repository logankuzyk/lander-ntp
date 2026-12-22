import { describe, expect, it } from 'vitest'

import { rule } from '@/test/styles'

/**
 * happy-dom cannot lay anything out, so these only guard the rules that were measured to matter
 * (in a real browser, on the built Storybook; the measurements are in the pull request).
 */
describe('the Clock styles', () => {
  it('draws the time at v0.2.3’s size in the middle, half that elsewhere, and scales it with Size', () => {
    expect(rule('.widget-box')).toMatch(
      /--clock-digits:\s*calc\(clamp\(4rem, 16vw, 9rem\) \* var\(--clock-place\) \* var\(--widget-size\)\)/,
    )
    expect(rule('.widget-box')).toMatch(/--clock-place:\s*0\.5/)
    expect(rule(".widget-box[data-slot='middle-centre']")).toMatch(/--clock-place:\s*1/)
    expect(rule('.clock__time')).toMatch(/font-size:\s*var\(--clock-digits\)/)
  })

  it('draws the date the same way, but never smaller than the lines of a Weather', () => {
    expect(rule('.clock__date').replace(/\s+/g, ' ')).toContain(
      'max(0.875rem, clamp(1rem, 2.2vw, 1.4rem) * var(--clock-place)) * var(--widget-size)',
    )
  })

  it('lines the time and the date up on the side of its Slot', () => {
    expect(rule('.clock')).toMatch(/justify-items:\s*var\(--widget-align\)/)
  })

  it('keeps the time on one line', () => {
    expect(rule('.clock__time')).toMatch(/white-space:\s*nowrap/)
  })
})
