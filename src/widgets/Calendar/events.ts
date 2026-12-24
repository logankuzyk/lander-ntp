import * as v from 'valibot'

/** How far ahead events are shown: today, and this many days after it. */
export const DAYS_AHEAD = 7

/** How long before an event starts it can be joined. */
export const JOIN_BEFORE_MS = 10 * 60_000

type Shared = {
  calendarId: string
  connectionId: string
  id: string
  /** Where to join by video, always https. */
  joinLink: string | null
  /** The event in Google Calendar. */
  link: string | null
  place: string | null
  /** Null for an event without one, or that only shows free or busy: the Widget says what to call it. */
  title: string | null
  /** The invitation's own id, the same on every calendar that has it. */
  uid?: string | null
}

/**
 * An event as the Widget shows it. An all-day event is dates ("2026-10-07") and never a moment, as
 * it is on its day in every time zone; the others are epoch ms. `end` is the first date, or moment,
 * the event is over.
 */
export type CalendarEvent = Shared &
  ({ allDay: false; end: number; start: number } | { allDay: true; end: string; start: string })

/** An event with what tells which of its copies to show. `mergeEvents` takes that off. */
export type ReadEvent = CalendarEvent & { accepted: boolean; uid: string | null }

/** Which calendar an event was read from. */
export type ReadFrom = {
  calendarId: string
  connectionId: string
  /** Whether the calendar only says when its owner is free or busy. */
  freeBusyOnly?: boolean
}

export type DayOfEvents = {
  /** The date on the device, such as "2026-10-07". */
  day: string
  events: CalendarEvent[]
}

const optionalString = v.optional(v.string())

const LinksSchema = v.object({
  conferenceData: v.optional(
    v.object({
      entryPoints: v.optional(
        v.array(v.object({ entryPointType: optionalString, uri: optionalString })),
      ),
    }),
  ),
  description: optionalString,
  hangoutLink: optionalString,
  location: optionalString,
})

const DateSchema = v.object({ date: v.pipe(v.string(), v.isoDate()) })

/** Refused without an offset, as it would be read as the device's own time. */
const MomentSchema = v.object({
  dateTime: v.pipe(
    v.string(),
    v.isoTimestamp(),
    v.transform((value) => Date.parse(value)),
    v.number(),
  ),
})

const DetailsSchema = v.object({
  ...LinksSchema.entries,
  attendees: v.optional(
    v.array(v.object({ responseStatus: optionalString, self: v.optional(v.boolean()) })),
  ),
  eventType: optionalString,
  htmlLink: optionalString,
  iCalUID: optionalString,
  id: v.string(),
  status: optionalString,
  summary: optionalString,
})

const EventSchema = v.union([
  v.object({ ...DetailsSchema.entries, end: DateSchema, start: DateSchema }),
  v.object({ ...DetailsSchema.entries, end: MomentSchema, start: MomentSchema }),
])

/**
 * Google's event as ours. Null for one that is not shown: it was cancelled, the person declined it,
 * it only says where they work from, or it is of a shape this does not know.
 */
export function readEvent(
  resource: unknown,
  { calendarId, connectionId, freeBusyOnly = false }: ReadFrom,
): ReadEvent | null {
  const result = v.safeParse(EventSchema, resource)
  if (!result.success) return null
  const event = result.output
  // `self` is the entry of whoever's calendar this copy is on.
  const response = event.attendees?.find(({ self }) => self)?.responseStatus
  if (
    event.status === 'cancelled' ||
    event.eventType === 'workingLocation' ||
    response === 'declined'
  )
    return null
  return {
    ...('date' in event.start
      ? { allDay: true, end: (event.end as typeof event.start).date, start: event.start.date }
      : {
          allDay: false,
          end: (event.end as typeof event.start).dateTime,
          start: event.start.dateTime,
        }),
    accepted: response === 'accepted',
    calendarId,
    connectionId,
    id: event.id,
    joinLink: joinLinkOf(event),
    link: safeLink(event.htmlLink)?.href ?? null,
    place: event.location?.trim() || null,
    title: freeBusyOnly ? null : event.summary?.trim() || null,
    uid: event.iCalUID ?? null,
  }
}

/**
 * The events of several calendars as one list, with an event that is on more than one of them there
 * once: the copy the person accepted or, without one, the first that has a title.
 */
export function mergeEvents(lists: ReadEvent[][]): CalendarEvent[] {
  const kept = new Map<unknown, ReadEvent>()
  for (const event of lists.flat()) {
    // The occurrences of a repeating event share an iCalUID, so the start is needed as well.
    const key = event.uid === null ? event : `${event.start} ${event.uid}`
    const copy = kept.get(key)
    if (!copy || rank(event) > rank(copy)) kept.set(key, event)
  }
  return [...kept.values()].map(({ accepted: _accepted, ...event }) => event)
}

const rank = ({ accepted, title }: ReadEvent) => (accepted ? 2 : 0) + (title === null ? 0 : 1)

/**
 * The events to show now, by the day on the device each is shown under. Events that have ended are
 * left out, and one that began before today is under today.
 */
export function eventsByDay(events: CalendarEvent[], now: number): DayOfEvents[] {
  const today = dayOf(now)
  const last = dayOf(startOfDay(now, DAYS_AHEAD))
  const days = new Map<string, CalendarEvent[]>()
  for (const event of [...events].sort(inOrder)) {
    if (hasEnded(event, now, today)) continue
    const start = event.allDay ? event.start : dayOf(event.start)
    if (start > last) continue
    const day = start < today ? today : start
    days.set(day, [...(days.get(day) ?? []), event])
  }
  return [...days]
    .map(([day, events]) => ({ day, events }))
    .sort((a, b) => (a.day < b.day ? -1 : 1))
}

function inOrder(a: CalendarEvent, b: CalendarEvent): number {
  if (a.allDay !== b.allDay) return a.allDay ? -1 : 1
  return a.start === b.start ? 0 : a.start < b.start ? -1 : 1
}

function hasEnded(event: CalendarEvent, now: number, today: string): boolean {
  if (!event.allDay) return event.end <= now
  // One that ends on the date it starts, which some calendars write, is still a day long.
  return event.end <= today && event.start < today
}

/** The start of the day on the device that is this many days after today. */
export function startOfDay(now: number, daysAhead: number): number {
  const date = new Date(now)
  // By the calendar and not in hours, as a day the clocks change is not 24 of them.
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + daysAhead).getTime()
}

/** The date on the device, written as Google writes one, so that the two compare as text. */
function dayOf(moment: number): string {
  const date = new Date(moment)
  return [
    String(date.getFullYear()).padStart(4, '0'),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
}

/** Whether to offer the join link now. */
export function canJoin(event: CalendarEvent, now: number): boolean {
  return (
    !event.allDay &&
    event.joinLink !== null &&
    now >= event.start - JOIN_BEFORE_MS &&
    now < event.end
  )
}

/** Where to join an event by video: what Google has for it, or else a link in its place or text. */
export function joinLinkOf({
  conferenceData,
  description = '',
  hangoutLink,
  location = '',
}: v.InferOutput<typeof LinksSchema>): string | null {
  const given = [
    ...(conferenceData?.entryPoints ?? [])
      .filter(({ entryPointType }) => entryPointType === 'video')
      .map(({ uri }) => uri),
    hangoutLink,
  ]
  const written = [...addressesIn(location), ...addressesIn(decodeEntities(description))]
  const link =
    given.map(safeLink).find((url) => url !== null) ??
    written.map(safeLink).find((url) => url !== null && isMeetingHost(url.hostname))
  return link?.href ?? null
}

/** An address that may be linked to: https, and with no user name to pass for its host. */
function safeLink(address: string | undefined): URL | null {
  if (!address) return null
  try {
    const url = new URL(address)
    return url.protocol === 'https:' && !url.username && !url.password ? url : null
  } catch {
    return null
  }
}

const isMeetingHost = (host: string) =>
  ['meet.google.com', 'teams.live.com', 'teams.microsoft.com'].includes(host) ||
  ['webex.com', 'zoom.us'].some((domain) => host === domain || host.endsWith(`.${domain}`))

/**
 * The web addresses in some text, or in the tags of some HTML. The http ones are taken too, so that
 * an address inside another's query is not mistaken for one of its own.
 */
const addressesIn = (text: string): string[] =>
  (text.match(/\bhttps?:\/\/[^\s"'<>]+/gi) ?? []).map((address) =>
    address.replace(/[!),.:;?\]}]+$/, ''),
  )

const ENTITIES: Record<string, string> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  nbsp: ' ',
  quot: '"',
}

/**
 * The description is HTML from whoever sent the invitation, so it is only ever read as text. This
 * undoes its escapes, for the addresses; each is checked after it, so one left alone does no harm.
 */
const decodeEntities = (html: string): string =>
  html.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|([a-z]{2,4}));/gi, (entity, hex, decimal, name) => {
    if (name) return ENTITIES[(name as string).toLowerCase()] ?? entity
    const code = hex ? parseInt(hex as string, 16) : Number(decimal)
    return code <= 0x10ffff ? String.fromCodePoint(code) : entity
  })
