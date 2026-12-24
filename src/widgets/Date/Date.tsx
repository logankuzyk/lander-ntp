import { useEffect, useState } from 'preact/hooks'

import {
  type DateFormat,
  formatDateLine,
  formatDay,
  formatMonth,
  formatWeekday,
  isoWeek,
  monthWeeks,
  type WeekStart,
  weekStrip,
} from './dateParts'

/** How the Date is drawn: one line, a card with the day large, this week, or this month. */
export type DateLook = 'card' | 'line' | 'month' | 'week'

export type DateProps = {
  /** Off, all of it is the regular weight. */
  bold?: boolean
  format: DateFormat
  locale?: string
  look: DateLook
  showYear: boolean
  simulatedToday?: Date
  weekNumbers: boolean
  weekStartsOn: WeekStart
}

/** The ISO number of a drawn week, which is its Thursday's whichever day it starts on. */
const weekNumber = (days: readonly Date[]) => isoWeek(days.find((day) => day.getDay() === 4)!)

/** Re-renders at local midnight and when a background tab becomes visible again. */
function useToday(simulatedToday?: Date) {
  const [today, setToday] = useState(() => simulatedToday ?? new globalThis.Date())

  useEffect(() => {
    if (simulatedToday) return
    let timer: ReturnType<typeof setTimeout>
    const refresh = () => {
      setToday(new globalThis.Date())
      schedule()
    }
    const schedule = () => {
      clearTimeout(timer)
      const now = new globalThis.Date()
      const midnight = new globalThis.Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      timer = setTimeout(refresh, midnight.getTime() - now.getTime())
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    schedule()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [simulatedToday])

  return today
}

export function Date({
  bold = true,
  format,
  locale,
  look,
  showYear,
  simulatedToday,
  weekNumbers,
  weekStartsOn,
}: DateProps) {
  const today = useToday(simulatedToday)
  const className = (look: string) =>
    ['date', look, format === 'long' && 'date--long', !bold && 'date--regular']
      .filter(Boolean)
      .join(' ')

  if (look === 'week') {
    const days = weekStrip(today, weekStartsOn)
    return (
      <div aria-label={formatMonth(today, locale)} class={className('date--week')}>
        {weekNumbers && (
          <span class="date__week-of-year">
            <span aria-hidden="true">#</span>
            <span>
              <span class="visually-hidden">Week </span>
              {weekNumber(days)}
            </span>
          </span>
        )}
        {days.map((day) => (
          <time
            aria-current={day.toDateString() === today.toDateString() ? 'date' : undefined}
            class="date__week-day"
            dateTime={day.toISOString()}
            key={day.toISOString()}
          >
            <span>{formatWeekday(day, locale, format === 'short' ? 'narrow' : 'short')}</span>
            <strong>{formatDay(day, locale)}</strong>
          </time>
        ))}
      </div>
    )
  }

  if (look === 'month') {
    const weeks = monthWeeks(today, weekStartsOn)
    return (
      <div class={className('date--grid')}>
        <strong class="date__month">
          {formatMonth(today, locale, showYear, format === 'short' ? 'short' : 'long')}
        </strong>
        <div class={`date__calendar${weekNumbers ? ' date__calendar--weeks' : ''}`}>
          {weekNumbers && (
            <span aria-hidden="true" class="date__week-number-label">
              #
            </span>
          )}
          {weeks[0]!.map((day) => (
            <span
              class="date__weekday"
              key={`weekday-${day.getDay()}`}
              title={format === 'long' ? formatWeekday(day, locale, 'long') : undefined}
            >
              {formatWeekday(day, locale, format === 'short' ? 'narrow' : 'short')}
            </span>
          ))}
          {weeks.flatMap((week, index) => [
            ...(weekNumbers
              ? [
                  <span class="date__week-number" key={`week-${index}`}>
                    {weekNumber(week)}
                  </span>,
                ]
              : []),
            ...week.map((day) => (
              <time
                aria-current={day.toDateString() === today.toDateString() ? 'date' : undefined}
                class={`date__grid-day${day.getMonth() === today.getMonth() ? '' : ' date__grid-day--outside'}`}
                dateTime={day.toISOString()}
                key={day.toISOString()}
              >
                {formatDay(day, locale)}
              </time>
            )),
          ])}
        </div>
      </div>
    )
  }

  if (look === 'line') {
    return (
      <time class={className('date--line')} dateTime={today.toISOString()}>
        {formatDateLine(today, { format, locale, showYear })}
      </time>
    )
  }

  return (
    <div class={className('date--card')}>
      <span class="date__card-weekday">
        {formatWeekday(today, locale, format === 'short' ? 'short' : 'long')}
      </span>
      <strong class="date__card-day">{formatDay(today, locale)}</strong>
      <span class="date__card-month">
        {new Intl.DateTimeFormat(locale, {
          month: format === 'short' ? 'short' : 'long',
          ...(showYear ? { year: 'numeric' } : {}),
        }).format(today)}
      </span>
    </div>
  )
}
