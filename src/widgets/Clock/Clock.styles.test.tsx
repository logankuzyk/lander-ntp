import { describe, expect, it } from 'vitest'

import { rule } from '@/test/styles'

/**
 * happy-dom cannot lay anything out, so these only guard the rules that were measured to matter
 * (in a real browser, on the built Storybook; the measurements are in the pull request).
 */
describe('the Clock styles', () => {
  it('draws the time and the date at v0.2.3’s size at Medium, and scales both with Size', () => {
    expect(rule('.clock__time')).toContain(
      'font-size: calc(clamp(4rem, 16vw, 9rem) * var(--widget-size))',
    )
    expect(rule('.clock__date')).toContain(
      'font-size: calc(clamp(1rem, 2.2vw, 1.4rem) * var(--widget-size))',
    )
  })

  it('lines the time and the date up on the side of its Slot', () => {
    expect(rule('.clock')).toMatch(/justify-items:\s*var\(--widget-align\)/)
  })

  it('keeps the time on one line', () => {
    expect(rule('.clock__time')).toMatch(/white-space:\s*nowrap/)
  })
})
