// Written by hand in the shapes Google documents, for the tests and the stories. None of this came
// from a Google account: every name, address, id and link is made up.
// https://developers.google.com/workspace/calendar/api/v3/reference/events

/** A Wednesday morning in Victoria. The events below are the week that follows it. */
export const FIXTURE_NOW = Date.parse('2026-10-07T09:00:00-07:00')

export type GoogleEventFixture = Record<string, unknown>

/** An event with a time, that the person has accepted. */
export const makeGoogleEvent = (overrides: GoogleEventFixture = {}): GoogleEventFixture => ({
  attendees: [
    { responseStatus: 'accepted', self: true },
    { organizer: true, responseStatus: 'accepted' },
  ],
  end: { dateTime: '2026-10-07T10:30:00-07:00', timeZone: 'America/Vancouver' },
  eventType: 'default',
  htmlLink: 'https://www.google.com/calendar/event?eid=bWFkZS11cA',
  iCalUID: 'planning@google.com',
  id: 'planning',
  start: { dateTime: '2026-10-07T10:00:00-07:00', timeZone: 'America/Vancouver' },
  status: 'confirmed',
  summary: 'Planning',
  ...overrides,
})

/** An event of whole days. `end` is the day after its last, as Google gives it. */
export const makeGoogleAllDayEvent = (
  start: string,
  end: string,
  overrides: GoogleEventFixture = {},
): GoogleEventFixture =>
  makeGoogleEvent({
    attendees: undefined,
    end: { date: end },
    iCalUID: `day-${start}@google.com`,
    id: `day-${start}`,
    start: { date: start },
    summary: 'Day off',
    ...overrides,
  })

/** What Google Meet puts on an event. */
export const MEET_CONFERENCE = {
  conferenceId: 'aaa-bbbb-ccc',
  conferenceSolution: { key: { type: 'hangoutsMeet' }, name: 'Google Meet' },
  entryPoints: [
    { entryPointType: 'phone', label: '+1 604-555-0100', uri: 'tel:+1-604-555-0100' },
    {
      entryPointType: 'video',
      label: 'meet.google.com/aaa-bbbb-ccc',
      uri: 'https://meet.google.com/aaa-bbbb-ccc',
    },
  ],
}

/** An invitation sent from Zoom, which has its link in the description and nowhere else. */
export const ZOOM_DESCRIPTION =
  '<p>Sam is inviting you to a scheduled Zoom meeting.</p><p>Join Zoom Meeting<br>' +
  '<a href="https://us02web.zoom.us/j/5550100?pwd=made&amp;from=up">Join</a></p>'

/** One calendar's week: every kind of event the Widget has to draw, and three it leaves out. */
export const GOOGLE_EVENTS: GoogleEventFixture[] = [
  makeGoogleAllDayEvent('2026-10-06', '2026-10-09', { summary: 'Conference' }),
  makeGoogleEvent({ conferenceData: MEET_CONFERENCE }),
  makeGoogleEvent({
    end: { dateTime: '2026-10-07T14:00:00-07:00' },
    iCalUID: 'lunch@google.com',
    id: 'lunch',
    location: '100 Example Street, Victoria',
    start: { dateTime: '2026-10-07T13:00:00-07:00' },
    summary: 'Lunch with Sam',
  }),
  makeGoogleEvent({
    description: ZOOM_DESCRIPTION,
    end: { dateTime: '2026-10-08T09:30:00-07:00' },
    iCalUID: 'review@example.com',
    id: 'review',
    start: { dateTime: '2026-10-08T09:00:00-07:00' },
    summary: 'Design review with a title that is far too long to fit on one line of the Widget',
  }),
  makeGoogleEvent({
    attendees: undefined,
    end: { dateTime: '2026-10-08T16:00:00-07:00' },
    iCalUID: 'untitled@google.com',
    id: 'untitled',
    start: { dateTime: '2026-10-08T15:00:00-07:00' },
    summary: undefined,
  }),
  makeGoogleAllDayEvent('2026-10-12', '2026-10-13', { summary: 'Thanksgiving' }),
  makeGoogleEvent({
    attendees: [{ responseStatus: 'declined', self: true }],
    iCalUID: 'declined@google.com',
    id: 'declined',
    summary: 'Declined',
  }),
  makeGoogleAllDayEvent('2026-10-07', '2026-10-08', {
    eventType: 'workingLocation',
    summary: 'Home',
  }),
  { id: 'cancelled', status: 'cancelled' },
]

/** A page of `events.list`. */
export const makeEventsPage = (
  items: unknown[] = GOOGLE_EVENTS,
  overrides: Record<string, unknown> = {},
) => ({ accessRole: 'owner', items, kind: 'calendar#events', ...overrides })

/** A page of `calendarList.list`. */
export const makeCalendarsPage = (
  items: unknown[] = [
    { id: 'holidays@example.com', summary: 'Holidays in Canada' },
    { id: 'team@example.com', summary: 'team-7f', summaryOverride: 'Team' },
    { id: 'person@example.com', primary: true, summary: 'person@example.com' },
  ],
  overrides: Record<string, unknown> = {},
) => ({ items, kind: 'calendar#calendarList', ...overrides })

/** The body of a refusal, as in https://developers.google.com/workspace/calendar/api/guides/errors. */
export const makeGoogleError = (code: number, reason: string, message = reason) => ({
  error: { code, errors: [{ domain: 'global', message, reason }], message },
})
