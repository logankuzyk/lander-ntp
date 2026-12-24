import { type CalendarEvent, JOIN_BEFORE_MS, startOfDay } from './events'

/** When what is shown changes next: an event starts, ends or can be joined, or the day is over. */
export function nextMoment(events: readonly CalendarEvent[], now: number): number {
  const moments = events.flatMap((event) =>
    event.allDay ? [] : [event.start, event.end, ...(event.joinLink ? [joinableFrom(event)] : [])],
  )
  return Math.min(startOfDay(now, 1), ...moments.filter((moment) => moment > now))
}

const joinableFrom = (event: CalendarEvent & { allDay: false }) => event.start - JOIN_BEFORE_MS

/** An event's time: "All day", "Now" or when it starts. */
export type TimeWords = { allDay: string; now: string }

export function timeOf(
  event: CalendarEvent,
  now: number,
  hour12: boolean,
  words: TimeWords,
): string {
  if (event.allDay) return words.allDay
  return event.start <= now ? words.now : formatMoment(event.start, hour12)
}

/** Unlike the Clock it says am or pm, as an event is not always near. */
export const formatMoment = (at: number, hour12: boolean): string =>
  new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    hourCycle: hour12 ? 'h12' : 'h23',
    minute: '2-digit',
  }).format(at)

/** The moment a date begins on the device. */
const startOf = (day: string): Date => {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number]
  return new Date(year, month - 1, date)
}

const isSameDay = (one: number, other: number) => startOfDay(one, 0) === startOfDay(other, 0)

/** When an event is over: a time, with its day if that is another, or an all-day event's last day. */
export function endOf(event: CalendarEvent, hour12: boolean): string | null {
  if (event.allDay) {
    const last = startOf(event.end)
    last.setDate(last.getDate() - 1)
    return last > startOf(event.start) ? formatDay(last) : null
  }
  const time = formatMoment(event.end, hour12)
  return isSameDay(event.start, event.end) ? time : `${formatDay(new Date(event.end))}, ${time}`
}

const formatDay = (date: Date) =>
  new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', weekday: 'long' }).format(
    date,
  )

/** What a later day is called: "Thursday", and with its date once that is a week away. */
export function headingOf(day: string, now: number, tomorrow: string): string {
  const date = startOf(day)
  if (date.getTime() === startOfDay(now, 1)) return tomorrow
  return date.getTime() < startOfDay(now, 7)
    ? new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(date)
    : formatDay(date)
}

export const isToday = (day: string, now: number) => startOf(day).getTime() === startOfDay(now, 0)
