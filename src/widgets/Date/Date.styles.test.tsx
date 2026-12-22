import { describe, expect, it } from 'vitest'

import { rule } from '@/test/styles'

/**
 * happy-dom cannot lay anything out, so these only guard the rules that were measured to matter
 * (in a real browser, on the built Storybook; the measurements are in the pull request).
 */
describe('Date styles', () => {
  it.each(['.date--line', '.date--card', '.date--week', '.date--grid'])(
    'gives %s a type size of its own, which scales with Size',
    (selector) => {
      expect(rule(selector)).toMatch(/font-size:\s*calc\([\d.]+rem \* var\(--widget-size\)\)/)
    },
  )

  it.each([
    '.date--line',
    '.date__card-weekday,\n.date__card-month',
    '.date__week-day strong,\n.date__week-of-year > span:last-child',
    '.date__month',
  ])('gives %s the weight that Bold sets', (selector) => {
    expect(rule(selector)).toContain('font-weight: var(--date-weight)')
  })

  it('keeps the line on one line', () => {
    expect(rule('.date--line')).toContain('white-space: nowrap')
  })

  it('lines the day card up on the side of its Slot', () => {
    expect(rule('.date--card')).toMatch(/justify-items:\s*var\(--widget-align\)/)
  })

  it('uses the page font for text and a serif numeral in the day card', () => {
    expect(rule('.date')).toContain('text-shadow: var(--text-shadow)')
    expect(rule('.date__card-day')).toMatch(
      /font-family: var\(--font-serif, 'Instrument Serif', serif\)/,
    )
  })

  it('lets a column of days grow for a long weekday rather than cut it off', () => {
    expect(rule('.date__calendar')).toContain('minmax(1.8em, auto)')
    expect(rule('.date--grid.date--long .date__weekday')).toContain('white-space: nowrap')
    expect(rule('.date--week.date--long .date__week-day > span')).toContain('white-space: nowrap')
  })
})
