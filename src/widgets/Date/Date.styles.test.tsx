import { describe, expect, it } from 'vitest'

import { rule } from '@/test/styles'

describe('Date styles', () => {
  it('sizes its text from both dimensions of the Widget box', () => {
    for (const selector of ['.date--line', '.date--card', '.date--grid', '.date--week']) {
      expect(rule(selector)).toMatch(/font-size:\s*min\(/)
      expect(rule(selector)).toMatch(/cqw/)
      expect(rule(selector)).toMatch(/cqh/)
      expect(rule(selector)).not.toMatch(/[\d.]vw/)
    }
  })

  it('uses the page font for text and a serif numeral in the day card', () => {
    expect(rule('.date')).toContain('text-shadow: var(--text-shadow)')
    expect(rule('.date__card-day')).toMatch(
      /font-family: var\(--font-serif, 'Instrument Serif', serif\)/,
    )
  })

  it('aligns the month heading with the calendar grid', () => {
    expect(rule('.date__month')).toMatch(/text-align:\s*left(?:;|$)/)
  })

  it('keeps long month-grid weekday labels from being cut off', () => {
    const stylesheet = rule('.date--grid.date--long .date__weekday')
    expect(stylesheet).not.toContain('text-overflow: ellipsis')
    expect(rule('.date--grid.date--long .date__weekday')).toContain('font-size: 0.7em')
  })

  it('fits long week-strip labels inside their own columns', () => {
    const weekday = rule('.date--week.date--long .date__week-day span')
    expect(weekday).toContain('font-size: 0.8em')
    expect(weekday).toContain('white-space: nowrap')
    expect(rule('.date__week-day')).toContain('min-width: 0')
  })

  it('lets every Date layout scale below the minimum font size when its box is small', () => {
    for (const selector of ['.date--line', '.date--card', '.date--grid', '.date--week']) {
      const sizing = rule(selector)
      expect(sizing).toMatch(/font-size:\s*min\(/)
      expect(sizing).toContain('cqw')
      expect(sizing).toContain('cqh')
      expect(sizing).not.toContain('clamp(')
    }
  })
})
