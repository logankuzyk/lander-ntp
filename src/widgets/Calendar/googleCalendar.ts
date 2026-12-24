import * as v from 'valibot'

import {
  type CalendarEvent,
  DAYS_AHEAD,
  eventsByDay,
  mergeEvents,
  type ReadEvent,
  readEvent,
  startOfDay,
} from './events'

/** It answers extension pages with CORS (checked on 2026-12-22), so it needs no host permission. */
const API = 'https://www.googleapis.com/calendar/v3'

export const REQUEST_TIMEOUT_MS = 10_000

export const MAX_CONNECTIONS = 5
/** Across all the Connections. */
export const MAX_CALENDARS = 20
/** Of 250 events, or calendars, each. */
export const MAX_PAGES = 4
/** How many requests may be under way at once. */
export const MAX_REQUESTS = 4

/**
 * Google keeps an all-day event until its day ends in the calendar's own time zone, which can be 26
 * hours from the device's. So more is asked for either side, and `eventsByDay` drops what is over.
 */
const ZONES_APART_MS = 26 * 60 * 60_000

/**
 * Gives a Connection's access token: the one kept, or with `fresh` a new one, as Google refused the
 * last. Null when there is none to be had until the person reconnects. It rejects when it failed
 * for now, and has to settle by itself, as nothing here times it.
 */
export type GetToken = (connectionId: string, options: { fresh: boolean }) => Promise<string | null>

export type Connection = { id: string }

/** A Connection and which of its Google calendars to read. */
export type ConnectionCalendars = Connection & { calendarIds: string[] }

export type GoogleCalendar = { id: string; name: string; primary: boolean }

/** `reconnect` when only the person can put it right, and `failed` when it may work later. */
export type FailureReason = 'failed' | 'reconnect'

export type CalendarsAnswer = { calendars: GoogleCalendar[]; failure: FailureReason | null }

/** The events there are, and what could not be read for them. */
export type EventsAnswer = {
  events: CalendarEvent[]
  /** One for each Connection that failed, with those of its Google calendars that did. */
  failures: { calendarIds: string[]; connectionId: string; reason: FailureReason }[]
  /** The Google calendars that no longer exist, or that the person can no longer see. */
  gone: { calendarId: string; connectionId: string }[]
}

type Problem = 'gone' | FailureReason

/** The checked pages there were, and why there are no more if one could not be had. */
type Pages<T> = { pages: T[]; problem: Problem | null }

// `kind` is always there, which tells an empty page from the answer to something else.
const page = <K extends string>(kind: K) =>
  v.object({
    accessRole: v.optional(v.string()),
    items: v.optional(v.array(v.unknown()), []),
    kind: v.literal(kind),
    nextPageToken: v.optional(v.string()),
  })

const EventsPageSchema = page('calendar#events')
const CalendarsPageSchema = page('calendar#calendarList')

const CalendarSchema = v.object({
  id: v.string(),
  primary: v.optional(v.boolean(), false),
  summary: v.optional(v.string()),
  summaryOverride: v.optional(v.string()),
})

const ReasonSchema = v.object({ reason: v.optional(v.string()) })
const ErrorSchema = v.object({
  error: v.object({
    details: v.optional(v.array(ReasonSchema), []),
    errors: v.optional(v.array(ReasonSchema), []),
  }),
})

/** Why a 403 is about permission. Any other is about too many requests, or not the person's to fix. */
const PERMISSION_REASONS = [
  'ACCESS_TOKEN_SCOPE_INSUFFICIENT',
  'forbidden',
  'insufficientPermissions',
]

const EVENT_FIELDS =
  'accessRole,kind,nextPageToken,items(attendees(responseStatus,self),' +
  'conferenceData/entryPoints(entryPointType,uri),description,end(date,dateTime),eventType,' +
  'hangoutLink,htmlLink,iCalUID,id,location,start(date,dateTime),status,summary)'

const CALENDAR_FIELDS = 'kind,nextPageToken,items(id,primary,summary,summaryOverride)'

/**
 * Reads Google Calendar, straight from the page. Nothing here rejects: an answer says what could
 * not be read. A token goes from `getToken` into a request's header and nowhere else. Once `mayAsk`
 * says no, nothing more is asked, and what was still to be read has failed.
 */
export function createGoogleCalendar(getToken: GetToken, mayAsk = () => true) {
  return {
    /** The Google calendars a Connection can see, the person's own first. */
    async listCalendars({ id }: Connection): Promise<CalendarsAnswer> {
      const { pages, problem } = await getPages(
        '/users/me/calendarList',
        { fields: CALENDAR_FIELDS, maxResults: '250' },
        CalendarsPageSchema,
        createAccess(id, getToken, mayAsk),
      )
      const calendars = pages
        .flatMap(({ items }) => items)
        .flatMap((item) => {
          const result = v.safeParse(CalendarSchema, item)
          if (!result.success) return []
          const { id, primary, summary, summaryOverride } = result.output
          return [{ id, name: summaryOverride || summary || id, primary }]
        })
        .sort((a, b) => Number(b.primary) - Number(a.primary))
      return { calendars, failure: problem === 'gone' ? 'failed' : problem }
    },

    /**
     * The events to show now from the chosen Google calendars, in the order they are shown. Those
     * past the first 5 Connections and 20 calendars are not read.
     */
    async listEvents(connections: ConnectionCalendars[], now: number): Promise<EventsAnswer> {
      const chosen = connections
        .slice(0, MAX_CONNECTIONS)
        .flatMap(({ calendarIds, id: connectionId }) => {
          const access = createAccess(connectionId, getToken, mayAsk)
          return calendarIds.map((calendarId) => ({ access, calendarId, connectionId }))
        })
        .slice(0, MAX_CALENDARS)
      const params = {
        fields: EVENT_FIELDS,
        maxResults: '250',
        orderBy: 'startTime',
        singleEvents: 'true',
        timeMax: new Date(startOfDay(now, DAYS_AHEAD + 1) + ZONES_APART_MS).toISOString(),
        timeMin: new Date(now - ZONES_APART_MS).toISOString(),
      }
      const read = await eachOf(chosen, async ({ access, calendarId, connectionId }) => {
        const { pages, problem } = await getPages(
          `/calendars/${encodeURIComponent(calendarId)}/events`,
          params,
          EventsPageSchema,
          access,
        )
        const events = pages.flatMap(({ accessRole, items }) =>
          items
            .map((item) =>
              readEvent(item, {
                calendarId,
                connectionId,
                freeBusyOnly: accessRole === 'freeBusyReader',
              }),
            )
            .filter((event): event is ReadEvent => event !== null),
        )
        return { calendarId, connectionId, events, problem }
      })

      const failures: EventsAnswer['failures'] = []
      const gone: EventsAnswer['gone'] = []
      for (const { calendarId, connectionId, problem } of read) {
        if (problem === null) continue
        if (problem === 'gone') {
          gone.push({ calendarId, connectionId })
          continue
        }
        const failure = failures.find((failure) => failure.connectionId === connectionId)
        if (!failure) {
          failures.push({ calendarIds: [calendarId], connectionId, reason: problem })
          continue
        }
        failure.calendarIds.push(calendarId)
        if (problem === 'reconnect') failure.reason = problem
      }
      const merged = mergeEvents(read.map(({ events }) => events))
      return { events: eventsByDay(merged, now).flatMap(({ events }) => events), failures, gone }
    },
  }
}

/** A Connection's token for one answer, shared by its requests so that it is replaced once at most. */
type Access = {
  mayAsk: () => boolean
  /** A new token in place of one refused, or null if the one refused was already new. */
  replace: (refused: string) => Promise<string | null>
  token: () => Promise<string | null>
}

function createAccess(connectionId: string, getToken: GetToken, mayAsk: () => boolean): Access {
  let kept: Promise<string | null> | undefined
  let fresh: Promise<string | null> | undefined
  return {
    mayAsk,
    replace: async (refused) => {
      if (fresh && (await fresh) === refused) return null
      fresh ??= getToken(connectionId, { fresh: true })
      return fresh
    },
    token: () => fresh ?? (kept ??= getToken(connectionId, { fresh: false })),
  }
}

async function getPages<T extends { nextPageToken?: string }>(
  path: string,
  params: Record<string, string>,
  schema: v.GenericSchema<unknown, T>,
  access: Access,
): Promise<Pages<T>> {
  const pages: T[] = []
  let pageToken: string | undefined
  do {
    const answer = await getPage(
      path,
      { ...params, ...(pageToken && { pageToken }) },
      schema,
      access,
    )
    if (typeof answer === 'string') return { pages, problem: answer }
    pages.push(answer)
    pageToken = answer.nextPageToken
  } while (pageToken && pages.length < MAX_PAGES)
  return { pages, problem: null }
}

/** One page, with one more try and a new token if Google refuses the first. */
async function getPage<T extends object>(
  path: string,
  params: Record<string, string>,
  schema: v.GenericSchema<unknown, T>,
  access: Access,
): Promise<Problem | T> {
  try {
    const token = await access.token()
    if (token === null) return 'reconnect'
    if (!access.mayAsk()) return 'failed'
    const answer = await request(path, params, schema, token)
    if (answer !== 'reconnect') return answer
    const fresh = await access.replace(token)
    if (fresh === null) return 'reconnect'
    return access.mayAsk() ? await request(path, params, schema, fresh) : 'failed'
  } catch {
    // Dropped and not passed on: an error about a request can have its headers in it.
    return 'failed'
  }
}

/** Rejects on a network error, a timeout and a body that is not JSON. */
async function request<T extends object>(
  path: string,
  params: Record<string, string>,
  schema: v.GenericSchema<unknown, T>,
  token: string,
): Promise<Problem | T> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(`${API}${path}?${new URLSearchParams(params)}`, {
      // The events are the person's own, so the browser's cache is not to keep them.
      cache: 'no-store',
      credentials: 'omit',
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    })
    if (response.status === 401) return 'reconnect'
    if (response.status === 404) return 'gone'
    if (response.status === 403) return readRefusal(await response.json())
    if (!response.ok) return 'failed'
    const result = v.safeParse(schema, await response.json())
    return result.success ? result.output : 'failed'
  } finally {
    clearTimeout(timeout)
  }
}

/** What a 403 is about. */
function readRefusal(body: unknown): FailureReason {
  const result = v.safeParse(ErrorSchema, body)
  if (!result.success) return 'failed'
  const { details, errors } = result.output.error
  return [...details, ...errors].some(({ reason }) => reason && PERMISSION_REASONS.includes(reason))
    ? 'reconnect'
    : 'failed'
}

/** Runs `run` for each item, a few at a time, and gives the results in the items' order. */
async function eachOf<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = []
  const waiting = [...items.entries()]
  const worker = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift())
      results[next[0]] = await run(next[1])
  }
  await Promise.all(Array.from({ length: MAX_REQUESTS }, worker))
  return results
}
