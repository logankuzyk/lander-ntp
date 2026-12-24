import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  type CalendarEvent,
  canJoin,
  eventsByDay,
  joinLinkOf,
  mergeEvents,
  type ReadEvent,
  readEvent,
} from './events'
import {
  FIXTURE_NOW,
  GOOGLE_EVENTS,
  type GoogleEventFixture,
  makeGoogleAllDayEvent,
  makeGoogleEvent,
  MEET_CONFERENCE,
  ZOOM_DESCRIPTION,
} from './fixtures'

const FROM = { calendarId: 'person@example.com', connectionId: 'home' }
const MINUTE = 60_000

const read = (event: unknown, from = FROM) => readEvent(event, from)
const readAll = (events: unknown[], from = FROM) =>
  events.map((event) => read(event, from)).filter((event): event is ReadEvent => event !== null)

const timed = (id: string, start: string, end: string, overrides: GoogleEventFixture = {}) =>
  makeGoogleEvent({
    end: { dateTime: end },
    iCalUID: `${id}@google.com`,
    id,
    start: { dateTime: start },
    ...overrides,
  })

/** The ids shown under each day. */
const shown = (events: unknown[], now: number | string) =>
  Object.fromEntries(
    eventsByDay(
      mergeEvents([readAll(events)]),
      typeof now === 'string' ? new Date(now).getTime() : now,
    ).map(({ day, events }) => [day, events.map(({ id }) => id)]),
  )

/** Runs the tests inside with the device in a time zone. */
const inZone = (zone: string, tests: () => void) =>
  describe(`in ${zone}`, () => {
    const before = process.env.TZ
    beforeAll(() => {
      process.env.TZ = zone
      // If the worker ignored this, every zone would pass as one.
      expect(
        new Intl.DateTimeFormat('en', {
          dateStyle: 'short',
          hourCycle: 'h23',
          timeStyle: 'short',
          timeZone: zone,
        }).format(new Date(2026, 0, 15, 12)),
      ).toBe('1/15/26, 12:00')
    })
    afterAll(() => {
      if (before === undefined) delete process.env.TZ
      else process.env.TZ = before
    })
    tests()
  })

describe('readEvent', () => {
  it('keeps what the Widget shows of an event', () => {
    expect(
      read(makeGoogleEvent({ hangoutLink: 'https://meet.google.com/x', location: ' Room 4 ' })),
    ).toMatchObject({
      allDay: false,
      calendarId: 'person@example.com',
      connectionId: 'home',
      end: Date.parse('2026-10-07T17:30:00Z'),
      id: 'planning',
      joinLink: 'https://meet.google.com/x',
      link: 'https://www.google.com/calendar/event?eid=bWFkZS11cA',
      place: 'Room 4',
      start: Date.parse('2026-10-07T17:00:00Z'),
      title: 'Planning',
    })
  })

  it('keeps an all-day event as dates', () => {
    expect(read(makeGoogleAllDayEvent('2026-10-06', '2026-10-09'))).toMatchObject({
      allDay: true,
      end: '2026-10-09',
      start: '2026-10-06',
    })
  })

  it('has nothing for what an event leaves out', () => {
    const { end, id, start } = makeGoogleEvent()
    expect(read({ end, id, start })).toMatchObject({
      joinLink: null,
      link: null,
      place: null,
      title: null,
    })
  })

  it('hides a cancelled event, one the person declined and a working location', () => {
    expect(read(makeGoogleEvent({ status: 'cancelled' }))).toBeNull()
    expect(
      read(makeGoogleEvent({ attendees: [{ responseStatus: 'declined', self: true }] })),
    ).toBeNull()
    expect(read(makeGoogleEvent({ eventType: 'workingLocation' }))).toBeNull()
  })

  it('shows an event someone else declined, or that the person has not answered', () => {
    expect(
      read(
        makeGoogleEvent({
          attendees: [
            { responseStatus: 'declined' },
            { responseStatus: 'needsAction', self: true },
          ],
        }),
      ),
    ).not.toBeNull()
  })

  it('has no title for an event without one, or that only shows free or busy', () => {
    expect(read(makeGoogleEvent({ summary: undefined }))?.title).toBeNull()
    expect(read(makeGoogleEvent({ summary: '  ' }))?.title).toBeNull()
    expect(
      readEvent(makeGoogleEvent({ summary: 'Busy' }), { ...FROM, freeBusyOnly: true })?.title,
    ).toBeNull()
  })

  it('leaves out an event of a shape it does not know', () => {
    const unknown = [
      null,
      'event',
      {},
      makeGoogleEvent({ id: 7 }),
      makeGoogleEvent({ start: {} }),
      makeGoogleEvent({ end: undefined }),
      makeGoogleEvent({ start: { dateTime: 'tomorrow' } }),
      // Without an offset it would be read as the device's own time.
      makeGoogleEvent({ start: { dateTime: '2026-10-07T10:00:00' } }),
      makeGoogleEvent({ start: { date: '2026-10-07' } }),
      makeGoogleAllDayEvent('7 October', '8 October'),
    ]
    expect(readAll(unknown)).toEqual([])
  })

  it('does not link to an unsafe address', () => {
    for (const htmlLink of ['javascript:alert(1)', 'http://www.google.com/', 'not a link'])
      expect(read(makeGoogleEvent({ htmlLink }))?.link).toBeNull()
  })
})

describe('mergeEvents', () => {
  const answered = (responseStatus: string) => ({ attendees: [{ responseStatus, self: true }] })
  const work = { calendarId: 'work@example.com', connectionId: 'work' }
  const merge = (first: GoogleEventFixture[], second: GoogleEventFixture[]) =>
    mergeEvents([readAll(first), readAll(second, work)])

  it('shows an event on two calendars once, preferring the copy that was accepted', () => {
    const accepted = makeGoogleEvent(answered('accepted'))
    const waiting = makeGoogleEvent(answered('needsAction'))
    expect(merge([waiting], [accepted])).toMatchObject([{ connectionId: 'work' }])
    expect(merge([accepted], [waiting])).toMatchObject([{ connectionId: 'home' }])
    expect(merge([waiting], [waiting])).toMatchObject([{ connectionId: 'home' }])
  })

  it('prefers a copy that has the title, when neither was accepted', () => {
    const waiting = makeGoogleEvent(answered('tentative'))
    expect(merge([{ ...waiting, summary: undefined }], [waiting])).toMatchObject([
      { connectionId: 'work', title: 'Planning' },
    ])
  })

  it('matches the moment, however its offset is written, and all-day events by date', () => {
    const utc = makeGoogleEvent({
      end: { dateTime: '2026-10-07T17:30:00Z' },
      start: { dateTime: '2026-10-07T17:00:00Z' },
    })
    expect(merge([makeGoogleEvent()], [utc])).toHaveLength(1)
    const day = makeGoogleAllDayEvent('2026-10-07', '2026-10-08')
    expect(merge([day], [day])).toHaveLength(1)
  })

  it('keeps the occurrences of one repeating event, which share an iCalUID', () => {
    const next = makeGoogleEvent({
      end: { dateTime: '2026-10-08T10:30:00-07:00' },
      id: 'planning_2',
      start: { dateTime: '2026-10-08T10:00:00-07:00' },
    })
    expect(merge([makeGoogleEvent(), next], [])).toHaveLength(2)
  })

  it('keeps different events at one time, and those without an iCalUID', () => {
    expect(merge([makeGoogleEvent()], [makeGoogleEvent({ iCalUID: 'other' })])).toHaveLength(2)
    const bare = makeGoogleEvent({ iCalUID: undefined })
    expect(merge([bare], [bare])).toHaveLength(2)
  })

  it('gives events that hold only what the Widget shows, and what their copies share', () => {
    expect(Object.keys(merge([makeGoogleEvent()], [])[0]!).sort()).toEqual([
      'allDay',
      'calendarId',
      'connectionId',
      'end',
      'id',
      'joinLink',
      'link',
      'place',
      'start',
      'title',
      'uid',
    ])
  })
})

describe('eventsByDay', () => {
  // Times without an offset are the device's own; `at` turns one into what Google would send.
  const at = (local: string) => new Date(local).toISOString()
  const local = (id: string, start: string, end: string) => timed(id, at(start), at(end))

  // West and east of Greenwich, on it, and as far as the zones go to either side.
  const ZONES = [
    'America/Vancouver',
    'UTC',
    'Europe/London',
    'Asia/Kolkata',
    'Pacific/Kiritimati',
    'Pacific/Pago_Pago',
  ]

  for (const zone of ZONES)
    inZone(zone, () => {
      it('groups by the day on the device, with all-day events first and then by start', () => {
        expect(
          shown(
            [
              local('late', '2026-10-07T23:30', '2026-10-07T23:59'),
              local('early', '2026-10-07T00:15', '2026-10-07T23:00'),
              local('next', '2026-10-08T00:00', '2026-10-08T01:00'),
              makeGoogleAllDayEvent('2026-10-08', '2026-10-09'),
              makeGoogleAllDayEvent('2026-10-07', '2026-10-08'),
            ],
            '2026-10-07T00:05',
          ),
        ).toEqual({
          '2026-10-07': ['day-2026-10-07', 'early', 'late'],
          '2026-10-08': ['day-2026-10-08', 'next'],
        })
      })

      it('shows an all-day event on its own date from the first minute to the last', () => {
        const event = [makeGoogleAllDayEvent('2026-10-07', '2026-10-08')]
        const own = { '2026-10-07': ['day-2026-10-07'] }
        expect(shown(event, '2026-10-06T23:59')).toEqual(own)
        expect(shown(event, '2026-10-07T00:00')).toEqual(own)
        expect(shown(event, '2026-10-07T23:59')).toEqual(own)
        expect(shown(event, '2026-10-08T00:00')).toEqual({})
      })

      it('shows an event of several days under today while it runs', () => {
        const event = [makeGoogleAllDayEvent('2026-10-07', '2026-10-10')]
        expect(shown(event, '2026-10-06T12:00')).toEqual({ '2026-10-07': ['day-2026-10-07'] })
        expect(shown(event, '2026-10-08T12:00')).toEqual({ '2026-10-08': ['day-2026-10-07'] })
        expect(shown(event, '2026-10-09T23:59')).toEqual({ '2026-10-09': ['day-2026-10-07'] })
        expect(shown(event, '2026-10-10T00:00')).toEqual({})
      })

      it('shows an event that began before today under today, until it ends', () => {
        const event = [local('night', '2026-10-06T22:00', '2026-10-07T02:00')]
        expect(shown(event, '2026-10-06T23:00')).toEqual({ '2026-10-06': ['night'] })
        expect(shown(event, '2026-10-07T01:59')).toEqual({ '2026-10-07': ['night'] })
        expect(shown(event, '2026-10-07T02:00')).toEqual({})
      })

      it('looks seven days ahead, to the end of that day', () => {
        expect(
          shown(
            [
              local('seventh', '2026-10-14T23:00', '2026-10-15T01:00'),
              local('eighth', '2026-10-15T00:00', '2026-10-15T01:00'),
              makeGoogleAllDayEvent('2026-10-14', '2026-10-15'),
              makeGoogleAllDayEvent('2026-10-15', '2026-10-16'),
            ],
            '2026-10-07T09:00',
          ),
        ).toEqual({ '2026-10-14': ['day-2026-10-14', 'seventh'] })
      })
    })

  // The clocks go forward on the first date and back on the second. In Santiago and Beirut the first
  // has no midnight, and at Lord Howe they move by half an hour.
  const CHANGES = [
    ['America/Vancouver', '2025-03-09', '2025-11-02'],
    ['Europe/London', '2025-03-30', '2025-10-26'],
    ['America/Santiago', '2025-09-07', '2025-04-06'],
    ['Asia/Beirut', '2025-03-30', '2025-10-26'],
    ['Australia/Lord_Howe', '2025-10-05', '2025-04-06'],
  ] as const
  const next = (date: string, days = 1) =>
    new Date(Date.parse(date) + days * 24 * 60 * MINUTE).toISOString().slice(0, 10)

  for (const [zone, ...dates] of CHANGES)
    inZone(zone, () => {
      it.each(dates)('keeps each event on its day around the clock change on %s', (date) => {
        const after = next(date)
        const events = [
          makeGoogleAllDayEvent(date, after),
          makeGoogleAllDayEvent(after, next(date, 2)),
          local('noon', `${date}T12:00`, `${date}T12:30`),
          local('last', `${date}T23:30`, `${date}T23:45`),
          local('after', `${after}T00:30`, `${after}T01:00`),
        ]
        const expected = {
          [after]: [`day-${after}`, 'after'],
          [date]: [`day-${date}`, 'noon', 'last'],
        }
        expect(shown(events, `${next(date, -1)}T12:00`)).toEqual(expected)
        expect(shown(events, `${date}T04:00`)).toEqual(expected)
        expect(shown(events, `${date}T23:59`)).toEqual({
          [after]: expected[after],
          [date]: [`day-${date}`],
        })
        // Seven days ahead is seven dates, though one of the days was not 24 hours.
        const week = [makeGoogleAllDayEvent(next(date, 6), next(date, 7))]
        expect(shown(week, `${next(date, -1)}T23:30`)).toEqual({
          [next(date, 6)]: [`day-${next(date, 6)}`],
        })
        expect(shown(week, `${next(date, -2)}T23:30`)).toEqual({})
      })
    })

  it('shows an all-day event that ends as it starts for its one day', () => {
    const event = [makeGoogleAllDayEvent('2026-10-07', '2026-10-07')]
    expect(shown(event, '2026-10-07T12:00')).toEqual({ '2026-10-07': ['day-2026-10-07'] })
    expect(shown(event, '2026-10-08T00:00')).toEqual({})
  })

  inZone('America/Vancouver', () => {
    it('gives the week of the fixtures', () => {
      expect(shown(GOOGLE_EVENTS, FIXTURE_NOW)).toEqual({
        '2026-10-07': ['day-2026-10-06', 'planning', 'lunch'],
        '2026-10-08': ['review', 'untitled'],
        '2026-10-12': ['day-2026-10-12'],
      })
    })
  })
})

describe('joinLinkOf', () => {
  const MEET = 'https://meet.google.com/aaa-bbbb-ccc'
  const ZOOM = 'https://zoom.us/j/5550100'

  it('takes the video entry point, then the hangout link, then the place, then the description', () => {
    const event = {
      conferenceData: MEET_CONFERENCE,
      description: 'https://example.webex.com/meet/description',
      hangoutLink: 'https://meet.google.com/hangout',
      location: 'https://zoom.us/j/place',
    }
    expect(joinLinkOf(event)).toBe(MEET)
    expect(joinLinkOf({ ...event, conferenceData: undefined })).toBe(event.hangoutLink)
    const { description, location } = event
    expect(joinLinkOf({ description, location })).toBe(location)
    expect(joinLinkOf({ description })).toBe(description)
    expect(joinLinkOf({})).toBeNull()
  })

  it('takes no entry point but a video one', () => {
    const entryPoints = [
      { entryPointType: 'more', uri: 'https://meet.google.com/more' },
      { entryPointType: 'phone', uri: 'tel:+1-604-555-0100' },
    ]
    expect(joinLinkOf({ conferenceData: { entryPoints } })).toBeNull()
  })

  it('goes on to the next when what Google gives is not safe', () => {
    for (const uri of [
      'http://meet.google.com/a',
      'https://person@meet.google.com/a',
      'https://person:word@meet.google.com/a',
      'https://:word@meet.google.com/a',
      'javascript:alert(1)',
      'data:text/html,hello',
      'zoommtg://zoom.us/join',
      'meet',
    ]) {
      const conferenceData = { entryPoints: [{ entryPointType: 'video', uri }] }
      expect(joinLinkOf({ conferenceData, hangoutLink: MEET }), uri).toBe(MEET)
      expect(joinLinkOf({ hangoutLink: uri, location: ZOOM }), uri).toBe(ZOOM)
    }
  })

  it.each([
    MEET,
    ZOOM,
    'https://us02web.zoom.us/j/5550100?pwd=made.1',
    'https://teams.microsoft.com/l/meetup-join/19%3ameeting_made%40thread.v2/0?context=%7b%7d',
    'https://teams.live.com/meet/5550100',
    'https://webex.com/meet/made',
    'https://example.webex.com/meet/made',
  ])('finds %s in the place and in the description', (link) => {
    expect(joinLinkOf({ location: link })).toBe(link)
    expect(joinLinkOf({ location: `Room 4, or (${link}).` })).toBe(link)
    expect(joinLinkOf({ description: `Join:${link}\nSee you` })).toBe(link)
    expect(joinLinkOf({ description: `<a href="${link}">Join</a>` })).toBe(link)
    expect(joinLinkOf({ description: `<b>${link}</b><br>` })).toBe(link)
    expect(joinLinkOf({ description: `&lt;${link}&gt;&nbsp;now` })).toBe(link)
  })

  it('reads the address out of the HTML of a description', () => {
    expect(joinLinkOf({ description: ZOOM_DESCRIPTION })).toBe(
      'https://us02web.zoom.us/j/5550100?pwd=made&from=up',
    )
    expect(joinLinkOf({ description: 'https:&#47;&#x2F;zoom.us/j/1' })).toBe('https://zoom.us/j/1')
    expect(joinLinkOf({ description: `&#x110000; &unknown; ${ZOOM}` })).toBe(ZOOM)
  })

  it('takes the first link that will do', () => {
    expect(
      joinLinkOf({ description: `https://example.com http://zoom.us/j/1 ${ZOOM} ${MEET}` }),
    ).toBe(ZOOM)
  })

  it.each([
    'http://zoom.us/j/1',
    'https://zoom.us.example.com/j/1',
    'https://evilzoom.us/j/1',
    'https://notwebex.com/meet/a',
    'https://meet.google.com.example.com/a',
    'https://evil.meet.google.com/a',
    'https://google.com/a',
    'https://teams.microsoft.com.example.com/l',
    'https://person@zoom.us/j/1',
    'https://person:word@zoom.us/j/1',
    'https://zoom.us@example.com/j/1',
    'https://zoom.us&#64;example.com/j/1',
    'https://zoom.us%2eexample.com/j/1',
    'https://zoom.us。example.com/j/1',
    'https://zооm.us/j/1',
    'https://example.com/?next=https://zoom.us/j/1',
    'http://example.com/?next=https://zoom.us/j/1',
    'https://example.com\\@zoom.us/j/1',
    'https://example.com#@zoom.us/j/1',
    'javascript:alert("//zoom.us")',
    'zoommtg://zoom.us/join',
    'zoom.us/j/1',
    'https://',
  ])('has no link for %s', (address) => {
    expect(joinLinkOf({ location: address.replace('&#64;', '@') })).toBeNull()
    expect(joinLinkOf({ description: address })).toBeNull()
    expect(joinLinkOf({ description: `<a href="${address}">Join</a>` })).toBeNull()
  })

  it('reads a long description of nothing quickly', () => {
    const before = performance.now()
    for (const part of ['h', 'http', 'https://', '&#', '&amp'])
      expect(joinLinkOf({ description: part.repeat(20_000) })).toBeNull()
    expect(performance.now() - before).toBeLessThan(1000)
  })
})

describe('canJoin', () => {
  const event = mergeEvents([readAll([makeGoogleEvent({ conferenceData: MEET_CONFERENCE })])])[0]!
  const { end, start } = event as Extract<CalendarEvent, { allDay: false }>

  it('is from ten minutes before the start to the end', () => {
    expect(canJoin(event, start - 10 * MINUTE - 1)).toBe(false)
    expect(canJoin(event, start - 10 * MINUTE)).toBe(true)
    expect(canJoin(event, end - 1)).toBe(true)
    expect(canJoin(event, end)).toBe(false)
  })

  it('is never for an event without a link, or an all-day event', () => {
    expect(canJoin({ ...event, joinLink: null }, start)).toBe(false)
    const day = readAll([
      makeGoogleAllDayEvent('2026-10-07', '2026-10-08', { conferenceData: MEET_CONFERENCE }),
    ])[0]!
    expect(day.joinLink).not.toBeNull()
    expect(canJoin(day, start)).toBe(false)
  })
})
