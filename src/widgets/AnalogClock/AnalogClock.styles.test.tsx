import { describe, expect, it } from 'vitest'

import { css, rule } from '@/test/styles'

describe('the Analog clock styles', () => {
  it('is a square as tall as the Clock’s time would be in its Slot', () => {
    expect(rule('.analog-clock__dial')).toMatch(/width:\s*100%/)
    expect(rule('.analog-clock__dial')).toMatch(/height:\s*100%/)
    expect(rule('.analog-clock')).toMatch(/font-size:\s*var\(--clock-digits\)/)
    expect(rule('.analog-clock')).toMatch(/width:\s*1\.05em/)
    expect(rule('.analog-clock')).toMatch(/height:\s*1\.05em/)
    expect(rule('.clock__time')).toMatch(/line-height:\s*1\.05/)
  })

  it('gives the hands rounded ends and keeps the seconds hand thin', () => {
    expect(rule('.analog-clock__hand')).toMatch(/stroke-linecap:\s*round/)
    expect(rule('.analog-clock__hand--second')).toMatch(/stroke-width:\s*0\.8/)
  })

  it('keeps the seconds hand rotation centred on the dial', () => {
    for (const selector of ['.analog-clock__hand', '.analog-clock__hand--second']) {
      expect(rule(selector)).not.toMatch(/transform-(?:box|origin):/)
    }

    const animation = css.match(/@keyframes analog-tick\s*\{[\s\S]*?\n\}/)?.[0]
    expect(animation).toBeDefined()
    expect(animation).not.toMatch(/(?:transform|scale|rotate):/)
  })

  it('returns the seconds-hand tick to full opacity after a 70% pulse', () => {
    const animation = css.match(/@keyframes analog-tick\s*\{[\s\S]*?\n\}/)?.[0]
    expect(animation).toMatch(/from\s*\{\s*stroke-opacity:\s*0\.7;/)
    expect(animation).toMatch(/to\s*\{\s*stroke-opacity:\s*1;/)
  })

  it('removes the seconds-hand tick animation for reduced motion', () => {
    expect(rule('.analog-clock__hand--second')).toMatch(/animation:\s*analog-tick/)
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{\s*\.analog-clock__hand--second\s*\{\s*animation:\s*none/,
    )
  })

  it('keeps the date window border thin at every Widget size', () => {
    expect(rule('.analog-clock__date-window')).toMatch(/stroke-width:\s*1px(?:;|$)/)
    expect(rule('.analog-clock__date-window')).toMatch(/vector-effect:\s*non-scaling-stroke(?:;|$)/)
  })

  it('declares a central baseline for the date text', () => {
    expect(rule('.analog-clock__date')).toMatch(/dominant-baseline:\s*central(?:;|$)/)
  })

  it('uses proportional lining figures for the date text', () => {
    expect(rule('.analog-clock__date')).toMatch(
      /font-variant-numeric:\s*proportional-nums\s+lining-nums(?:;|$)/,
    )
  })
})
