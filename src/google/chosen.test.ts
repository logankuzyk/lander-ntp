import { itemBytes } from '@/sync/shapes'
import { MAX_CALENDARS } from '@/widgets/Calendar/googleCalendar'

import { calendarsToRead, chosenCalendars, eventsKey, MAIN, parseEventsKey } from './chosen'
import { makeConnection } from './fake'

const home = makeConnection()
const work = makeConnection({ account: 'person@work.example', id: 'work' })
const one = (connection: string, calendar = MAIN) => ({ calendar, connection })

it('starts with the main calendar of the first Google account, without its address', () => {
  expect(chosenCalendars(null, [home, work])).toEqual([one('home')])
  expect(MAIN).toBe('primary')
  expect(chosenCalendars(null, [])).toEqual([])
  expect(chosenCalendars([], [home])).toEqual([])
})

it('reads those of the Connections there are, each once, by Connection', () => {
  const chosen = [one('work', 'b'), one('home', 'a'), one('gone'), one('home'), one('home', 'a')]
  expect(calendarsToRead(chosen, [home, work])).toEqual([
    { calendarIds: ['a', MAIN], id: 'home' },
    { calendarIds: ['b'], id: 'work' },
  ])
})

it('reads no more than so many', () => {
  const many = Array.from({ length: 30 }, (_, at) => one('home', `c${at}`))
  expect(calendarsToRead(many, [home])[0]?.calendarIds).toHaveLength(MAX_CALENDARS)
})

it('has one key for the same calendars, and another for each account and once one works again', () => {
  const key = (email: string, chosen: ReturnType<typeof one>[], restored = 0) =>
    eventsKey(email, chosen, [{ ...home, restored }])
  const first = key('a@example.com', [one('home', 'a'), one('home', 'b')])
  expect(key('a@example.com', [one('home', 'b'), one('home', 'a')])).toBe(first)
  expect(key('b@example.com', [one('home', 'a'), one('home', 'b')])).not.toBe(first)
  expect(key('a@example.com', [one('home', 'a'), one('home', 'b')], 5)).not.toBe(first)
  // A Connection that has to be connected again keeps the events of the others where they are.
  expect(eventsKey('a@example.com', [one('home')], [{ ...home, needsReconnect: true }])).toBe(
    eventsKey('a@example.com', [one('home')], [home]),
  )
  expect(parseEventsKey('plan')).toBeNull()
})

it('leaves the Layout far under its bytes with as many calendars as there may be', () => {
  const calendars = Array.from({ length: MAX_CALENDARS }, (_, at) => ({
    // As long as Google's own get: 64 characters and its domain.
    calendar: `c_${String(at).padStart(64, '0')}@group.calendar.google.com`,
    connection: '0b0f4a3e-6c1d-4c57-9a9b-0c8f3f6f3c11',
  }))
  expect(
    itemBytes('layout', {
      v: 2,
      widgets: [
        {
          id: 'calendar',
          options: { atMost: '10', calendars, showJoin: true, showTitles: true },
          slot: 'top-left',
          type: 'calendar',
        },
      ],
    }),
  ).toBeLessThan(8192 / 2)
})
