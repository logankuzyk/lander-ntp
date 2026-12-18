import { describe, expect, it } from 'vitest'

import { rule } from '@/test/styles'

describe('Date styles', () => {
  it('sizes its text from the Widget box with container units and clamp', () => {
    for (const selector of ['.date--line', '.date--card', '.date--grid', '.date--week']) {
      expect(rule(selector)).toMatch(/font-size:[^;]*clamp\(/)
      expect(rule(selector)).toMatch(/cqw/)
      expect(rule(selector)).not.toMatch(/[\d.]vw/)
    }
  })

  it('uses the page font for text and a serif numeral in the day card', () => {
    expect(rule('.date')).toContain('text-shadow: var(--text-shadow)')
    expect(rule('.date__card-day')).toMatch(
      /font-family: var\(--font-serif, 'Instrument Serif', serif\)/,
    )
  })

  it('thins the Analog Clock date window border', () => {
    expect(rule('.analog-clock__date-window')).toMatch(/stroke-width:\s*1(?:;|$)/)
  })

  it('centres the Analog Clock date text vertically in its window', () => {
    expect(rule('.analog-clock__date')).toMatch(/dominant-baseline:\s*middle(?:;|$)/)
  })

  it('aligns the month heading with the calendar grid', () => {
    expect(rule('.date__month')).toMatch(/text-align:\s*left(?:;|$)/)
  })

  it('keeps long month-grid weekday labels from being cut off', () => {
    const stylesheet = rule('.date--grid.date--long .date__weekday')
    expect(stylesheet).not.toContain('text-overflow: ellipsis')
    expect(rule('.date--grid.date--long .date__weekday')).toContain(
      'font-size: clamp(0.4rem, 5cqw, 1rem)',
    )
  })

  it('fits long week-strip labels inside their own columns', () => {
    const weekday = rule('.date--week.date--long .date__week-day span')
    expect(weekday).toContain('font-size: clamp(0.5rem, 7cqw, 1.5rem)')
    expect(weekday).toContain('white-space: nowrap')
    expect(rule('.date__week-day')).toContain('min-width: 0')
  })
})
