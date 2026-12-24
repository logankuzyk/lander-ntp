import type { CalendarEvent } from './events'
import { endOf, formatMoment, headingOf, isToday, nextMoment, timeOf } from './moments'

const WORDS = { allDay: 'All day', now: 'Now' }
const MINUTE = 60_000
const shared = {
  calendarId: 'primary',
  connectionId: 'home',
  id: 'one',
  joinLink: 'https://meet.google.com/a',
  link: null,
  place: null,
  title: 'One',
}
const timed = (start: number, end: number, joinLink: string | null = shared.joinLink) =>
  ({ ...shared, allDay: false, end, joinLink, start }) satisfies CalendarEvent
const allDay = (start: string, end: string) =>
  ({ ...shared, allDay: true, end, start }) satisfies CalendarEvent
/** Not the narrow space that some versions put before am and pm. */
const plain = (value: string | null) => value?.replace(/\s/g, ' ')

describe.each(['America/Vancouver', 'UTC', 'Asia/Kolkata', 'Pacific/Kiritimati'])(
  'in %s',
  (zone) => {
    const before = process.env.TZ
    beforeAll(() => {
      process.env.TZ = zone
    })
    afterAll(() => {
      if (before === undefined) delete process.env.TZ
      else process.env.TZ = before
    })
    const at = (day: number, hour: number, minute = 0) =>
      new Date(2026, 9, day, hour, minute).getTime()

    it('waits for the next thing that changes, and for midnight without any', () => {
      const start = at(7, 10)
      const events = [timed(start, at(7, 11)), allDay('2026-10-07', '2026-10-08')]
      const moments = []
      let now = at(7, 9)
      // An upper bound, so that a moment that does not come cannot make it endless.
      for (let i = 0; i < 6 && now < at(8, 1); i += 1) moments.push((now = nextMoment(events, now)))
      expect(moments.slice(0, 5)).toEqual([
        start - 10 * MINUTE,
        start,
        at(7, 11),
        at(8, 0),
        at(9, 0),
      ])
      expect(nextMoment([timed(start, at(7, 11), null)], at(7, 9))).toBe(start)
    })

    it('says when it is, by the setting of the page', () => {
      const event = timed(at(7, 13, 5), at(7, 14))
      expect(timeOf(event, at(7, 9), false, WORDS)).toBe('13:05')
      expect(plain(timeOf(event, at(7, 9), true, WORDS))).toBe('1:05 PM')
      expect(timeOf(event, at(7, 13, 5) - 1, false, WORDS)).toBe('13:05')
      expect(timeOf(event, at(7, 13, 5), false, WORDS)).toBe('Now')
      expect(timeOf(allDay('2026-10-07', '2026-10-08'), at(7, 9), false, WORDS)).toBe('All day')
      expect(plain(formatMoment(at(7, 0), true))).toBe('12:00 AM')
      expect(formatMoment(at(7, 0), false)).toBe('00:00')
    })

    it('says when it is over, with the day when that is another', () => {
      expect(endOf(timed(at(7, 10), at(7, 11)), false)).toBe('11:00')
      expect(endOf(timed(at(7, 22), at(8, 1)), false)).toBe('Thursday, October 8, 01:00')
      expect(endOf(allDay('2026-10-07', '2026-10-08'), false)).toBeNull()
      expect(endOf(allDay('2026-10-06', '2026-10-09'), false)).toBe('Thursday, October 8')
    })

    it('names the later days, and dates the one a week away', () => {
      const now = at(7, 23, 59)
      expect(isToday('2026-10-07', now)).toBe(true)
      expect(isToday('2026-10-08', now)).toBe(false)
      expect(headingOf('2026-10-08', now, 'Tomorrow')).toBe('Tomorrow')
      expect(headingOf('2026-10-09', now, 'Tomorrow')).toBe('Friday')
      expect(headingOf('2026-10-13', now, 'Tomorrow')).toBe('Tuesday')
      expect(headingOf('2026-10-14', now, 'Tomorrow')).toBe('Wednesday, October 14')
    })
  },
)
