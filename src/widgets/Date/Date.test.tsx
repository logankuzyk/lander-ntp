import { act, render } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { Date } from './Date'

const options = {
  format: 'short' as const,
  look: 'line' as const,
  showYear: false,
  weekNumbers: false,
  weekStartsOn: 'monday' as const,
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new globalThis.Date(2025, 9, 18, 23, 59, 30))
})

afterEach(() => vi.useRealTimers())

describe('Date Widget', () => {
  it.each([
    ['line', 'date--line'],
    ['card', 'date--card'],
    ['week', 'date--week'],
    ['month', 'date--grid'],
  ] as const)('draws the %s look', (look, drawn) => {
    const { container } = render(<Date {...options} look={look} />)
    expect(container.firstElementChild?.classList.contains(drawn)).toBe(true)
  })

  it('shows the chosen format and year on the line', () => {
    const { container, rerender } = render(<Date {...options} format="short" showYear={false} />)
    expect(container.textContent).toBe('Sat, Oct 18')
    rerender(<Date {...options} format="long" showYear />)
    expect(container.textContent).toBe('Saturday, October 18, 2025')
  })

  it('shows or hides the year in the month grid heading', () => {
    const { container, rerender } = render(
      <Date {...options} format="long" locale="en-US" look="month" showYear />,
    )
    expect(container.querySelector('.date__month')?.textContent).toBe('October 2025')

    rerender(<Date {...options} format="long" locale="en-US" look="month" showYear={false} />)
    expect(container.querySelector('.date__month')?.textContent).toBe('October')
  })

  it('uses the chosen format in the month grid heading and weekday labels', () => {
    const { container, rerender } = render(
      <Date {...options} format="short" locale="en-US" look="month" />,
    )
    expect(container.querySelector('.date__month')?.textContent).toBe('Oct')
    expect([...container.querySelectorAll('.date__weekday')].map((day) => day.textContent)).toEqual(
      ['M', 'T', 'W', 'T', 'F', 'S', 'S'],
    )

    rerender(<Date {...options} format="long" locale="en-US" look="month" />)
    expect(container.querySelector('.date__month')?.textContent).toBe('October')
    expect([...container.querySelectorAll('.date__weekday')].map((day) => day.textContent)).toEqual(
      ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    )
  })

  it('uses the chosen format in the day card', () => {
    const { container, rerender } = render(
      <Date {...options} format="short" locale="en-US" look="card" />,
    )
    expect(container.querySelector('.date__card-weekday')?.textContent).toBe('Sat')
    expect(container.querySelector('.date__card-month')?.textContent).toBe('Oct')

    rerender(<Date {...options} format="long" locale="en-US" look="card" />)
    expect(container.querySelector('.date__card-weekday')?.textContent).toBe('Saturday')
    expect(container.querySelector('.date__card-month')?.textContent).toBe('October')
  })

  it('shows or hides the year in the day card month label', () => {
    const { container, rerender } = render(
      <Date {...options} format="long" locale="en-US" look="card" showYear />,
    )
    expect(container.querySelector('.date__card-month')?.textContent).toBe('October 2025')

    rerender(<Date {...options} format="long" locale="en-US" look="card" showYear={false} />)
    expect(container.querySelector('.date__card-month')?.textContent).toBe('October')
  })

  it('marks only today in the week strip', () => {
    const { container } = render(<Date {...options} look="week" />)
    const currentDay = container.querySelector('time[aria-current="date"]')

    expect(container.querySelectorAll('time[aria-current="date"]')).toHaveLength(1)
    expect(currentDay?.getAttribute('datetime')).toBe(
      new globalThis.Date(2025, 9, 18, 12).toISOString(),
    )
  })

  it('keeps week-strip weekdays compact in Short and the month label full', () => {
    const { container, rerender } = render(
      <Date {...options} format="short" locale="en-US" look="week" />,
    )
    expect(container.querySelector('.date--week')?.getAttribute('aria-label')).toBe('October 2025')
    expect(container.querySelector('.date__week-day span')?.textContent).toBe('M')

    rerender(<Date {...options} format="long" locale="en-US" look="week" />)
    expect(
      [...container.querySelectorAll('.date__week-day span')].map((day) => day.textContent),
    ).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
  })

  it.each(['monday', 'sunday'] as const)(
    'says the ISO week number of a week from %s, when asked to',
    (weekStartsOn) => {
      const { container, rerender } = render(
        <Date {...options} look="week" weekStartsOn={weekStartsOn} />,
      )
      expect(container.querySelector('.date__week-of-year')).toBeNull()
      rerender(<Date {...options} look="week" weekNumbers weekStartsOn={weekStartsOn} />)
      expect(container.querySelector('.date__week-of-year')?.textContent).toBe('#Week 42')
    },
  )

  it('shows the ISO week number and marks today in the month grid', () => {
    const { container } = render(<Date {...options} look="month" showYear weekNumbers />)
    expect(container.querySelectorAll('.date__week-number').length).toBe(5)
    expect(container.querySelector('[aria-current="date"]')?.textContent).toBe('18')
  })

  it.each(['monday', 'sunday'] as const)(
    'starts the January grid on %s and keeps ISO week 53 across the year boundary',
    (weekStartsOn) => {
      vi.setSystemTime(new globalThis.Date(2021, 0, 1, 12))
      const { container } = render(
        <Date {...options} look="month" weekNumbers weekStartsOn={weekStartsOn} />,
      )
      expect(container.querySelector('.date__week-number')?.textContent).toBe('53')
      const firstDay = container.querySelector('.date__weekday')?.textContent
      expect(firstDay).toBe(weekStartsOn === 'monday' ? 'M' : 'S')
    },
  )

  it('rolls over at local midnight and refreshes when a hidden tab becomes visible', async () => {
    const { container, rerender } = render(<Date {...options} />)
    expect(container.textContent).toBe('Sat, Oct 18')
    await act(async () => {
      vi.advanceTimersByTime(30_000)
    })
    expect(container.textContent).toBe('Sun, Oct 19')

    vi.setSystemTime(new globalThis.Date(2025, 9, 20, 8, 0))
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(container.textContent).toBe('Mon, Oct 20')
    rerender(<Date {...options} />)
  })

  it('does not read or write browser storage while showing a date', async () => {
    const get = vi.spyOn(fakeBrowser.storage.sync, 'get')
    const set = vi.spyOn(fakeBrowser.storage.sync, 'set')
    render(<Date {...options} look="card" />)
    await act(async () => Promise.resolve())
    expect(get).not.toHaveBeenCalled()
    expect(set).not.toHaveBeenCalled()
  })

  it.each(['line', 'card', 'week', 'month'] as const)(
    'has no bold text in %s without Bold',
    (look) => {
      const { container, rerender } = render(<Date {...options} look={look} />)
      expect(container.querySelector('.date--regular')).toBeNull()
      rerender(<Date {...options} bold={false} look={look} />)
      expect(container.firstElementChild?.classList.contains('date--regular')).toBe(true)
    },
  )
})
