import { describe, expect, it } from 'vitest'

import { css, rule } from '@/test/styles'

/**
 * happy-dom cannot lay anything out, so these only guard the rules that were measured to matter
 * (in a real browser, on the built Storybook; the measurements are in the pull request).
 */
describe('the Weather styles', () => {
  it('draws its type at v0.2.3’s size at Medium, and scales it with Size', () => {
    expect(rule('.weather')).toContain('font-size: calc(0.875rem * var(--widget-size))')
    expect(rule('.weather__now')).toContain('font-size: calc(2.25rem * var(--widget-size))')
  })

  it('is placed by its Slot, not fixed to the window', () => {
    expect(rule('.weather')).not.toMatch(/position:/)
    expect(rule('.weather')).toMatch(/justify-items:\s*var\(--widget-align\)/)
    expect(rule('.weather__details')).toMatch(/justify-items:\s*var\(--widget-align\)/)
  })

  it('draws the icons in ems of the type, so they scale with it', () => {
    expect(css).toMatch(/\.weather__now svg\s*{[^}]*width:\s*1em/)
    expect(css).toMatch(/\.weather__sun svg\s*{[^}]*width:\s*1\.15em/)
  })

  it('cuts a line short that is wider than the most a Weather takes', () => {
    const line = rule('.weather__details li')
    expect(line).toMatch(/overflow:\s*hidden/)
    expect(line).toMatch(/text-overflow:\s*ellipsis/)
    expect(line).toMatch(/white-space:\s*nowrap/)
    expect(rule('.weather')).toMatch(/max-width:/)
  })
})
