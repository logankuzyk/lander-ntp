import { describe, expect, it } from 'vitest'

import { rule } from '@/test/styles'

const TILE = ".widget-box[data-widget='quick-dial'][data-slot$='centre'] .quick-dial"

describe('Quick dial styles', () => {
  it('has the label beside the icon at the sides, with the icon on the outside', () => {
    expect(rule('.quick-dial')).not.toContain('flex-direction')
    expect(rule(".widget-box[data-slot$='right'] .quick-dial")).toMatch(
      /flex-direction:\s*row-reverse/,
    )
  })

  it('is a square tile over its label in the middle column', () => {
    expect(rule(TILE)).toMatch(/flex-direction:\s*column/)
    expect(rule(`${TILE}__icon`)).toMatch(/width:\s*4em;\s*height:\s*4em/)
  })

  it('has no name drawn on its frame, which would run into the next in a row', () => {
    expect(rule(".widget-box[data-widget='quick-dial'] .widget-box__name")).toContain(
      'display: none',
    )
  })

  it('scales with Size in both', () => {
    expect(rule('.quick-dial')).toContain('* var(--widget-size)')
    expect(rule(TILE)).toContain('* var(--widget-size)')
  })
})
