import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  FIXTURE_NOW,
  makeCalendarsPage,
  makeEventsPage,
  makeGoogleAllDayEvent,
  makeGoogleError,
  makeGoogleEvent,
} from './fixtures'
import {
  createGoogleCalendar,
  MAX_CALENDARS,
  MAX_CONNECTIONS,
  MAX_PAGES,
  MAX_REQUESTS,
  REQUEST_TIMEOUT_MS,
} from './googleCalendar'

type Call = { calendarId: string; headers: Headers; token: string; url: URL }
type Answer = { body?: unknown; status?: number }

const HOUR = 60 * 60_000

let calls: Call[]

/** Stands in for Google: `answer` says what each request gets. */
const serve = (answer: (call: Call) => Answer | Promise<Answer>) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (address: string, init: RequestInit) => {
      const url = new URL(address)
      const headers = new Headers(init.headers)
      const call = {
        calendarId: decodeURIComponent(/calendars\/([^/]+)\/events$/.exec(url.pathname)?.[1] ?? ''),
        headers,
        token: headers.get('authorization') ?? '',
        url,
      }
      calls.push(call)
      const { body, status = 200 } = await answer(call)
      return new Response(typeof body === 'string' ? body : JSON.stringify(body ?? {}), { status })
    }),
  )

const getToken = vi.fn<
  (connectionId: string, options: { fresh: boolean }) => Promise<string | null>
>(async (connectionId, { fresh }) => `secret-${connectionId}-${fresh ? 'fresh' : 'kept'}`)

const google = createGoogleCalendar(getToken)

const eventNamed = (id: string) => makeGoogleEvent({ iCalUID: id, id })
const home = { calendarIds: ['a'], id: 'home' }
const work = { calendarIds: ['b'], id: 'work' }
const ids = (events: { id: string }[]) => events.map(({ id }) => id).sort()
const freshTokens = () => getToken.mock.calls.filter(([, { fresh }]) => fresh)

const logged = ['debug', 'error', 'info', 'log', 'warn'] as const

beforeEach(() => {
  calls = []
  for (const level of logged) vi.spyOn(console, level)
})

afterEach(() => {
  // No token is ever in an address or in the console, whatever the test did.
  for (const { url } of calls) expect(url.href).not.toContain('secret')
  for (const level of logged) expect(console[level]).not.toHaveBeenCalled()
  getToken.mockClear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('listEvents', () => {
  it('asks for single events in order, and only for what is used', async () => {
    serve(() => ({ body: makeEventsPage() }))
    await google.listEvents([{ calendarIds: ['team#1/x@example.com'], id: 'home' }], FIXTURE_NOW)

    const { headers, url } = calls[0]!
    expect(url.origin).toBe('https://www.googleapis.com')
    expect(url.pathname).toBe('/calendar/v3/calendars/team%231%2Fx%40example.com/events')
    expect(url.searchParams.get('singleEvents')).toBe('true')
    expect(url.searchParams.get('orderBy')).toBe('startTime')
    expect(url.searchParams.get('fields')).toBe(
      'accessRole,kind,nextPageToken,items(attendees(responseStatus,self),conferenceData/entryPoints(entryPointType,uri),description,end(date,dateTime),eventType,hangoutLink,htmlLink,iCalUID,id,location,start(date,dateTime),status,summary)',
    )
    expect(headers.get('authorization')).toBe('Bearer secret-home-kept')
  })

  it('asks for nothing more once it may not', async () => {
    let may = true
    serve(() => {
      may = false
      return { body: makeEventsPage() }
    })
    const calendarIds = Array.from({ length: 12 }, (_, at) => `c${at}`)
    const { failures } = await createGoogleCalendar(getToken, () => may).listEvents(
      [{ calendarIds, id: 'home' }],
      FIXTURE_NOW,
    )
    expect(calls.length).toBeLessThanOrEqual(MAX_REQUESTS)
    expect(failures).toMatchObject([{ reason: 'failed' }])
  })

  it('asks for a little more than the week, as all-day events end by another zone', async () => {
    serve(() => ({ body: makeEventsPage([]) }))
    await google.listEvents([home], FIXTURE_NOW)

    const { searchParams } = calls[0]!.url
    const from = Date.parse(searchParams.get('timeMin')!)
    const to = Date.parse(searchParams.get('timeMax')!)
    // The widest two zones can be apart is 26 hours.
    expect(from).toBeLessThanOrEqual(FIXTURE_NOW - 26 * HOUR)
    expect(from).toBeGreaterThan(FIXTURE_NOW - 48 * HOUR)
    const lastDay = new Date(FIXTURE_NOW)
    lastDay.setDate(lastDay.getDate() + 7)
    lastDay.setHours(0, 0, 0, 0)
    expect(to).toBeGreaterThan(lastDay.getTime() + 26 * HOUR)
    expect(to).toBeLessThan(FIXTURE_NOW + 11 * 24 * HOUR)
  })

  it('gives the events there are to show, in order, from every calendar', async () => {
    serve(({ calendarId }) => ({
      body: makeEventsPage(
        calendarId === 'a'
          ? [
              makeGoogleAllDayEvent('2026-10-04', '2026-10-05'),
              makeGoogleEvent(),
              makeGoogleAllDayEvent('2026-10-20', '2026-10-21'),
            ]
          : [makeGoogleEvent(), makeGoogleAllDayEvent('2026-10-09', '2026-10-10')],
      ),
    }))
    const { events, failures, gone } = await google.listEvents([home, work], FIXTURE_NOW)
    expect(events.map(({ connectionId, id }) => [connectionId, id])).toEqual([
      ['home', 'planning'],
      ['work', 'day-2026-10-09'],
    ])
    expect(failures).toEqual([])
    expect(gone).toEqual([])
  })

  it('has no titles from a calendar that only shows free or busy', async () => {
    serve(() => ({ body: makeEventsPage([makeGoogleEvent()], { accessRole: 'freeBusyReader' }) }))
    const { events } = await google.listEvents([home], FIXTURE_NOW)
    expect(events).toMatchObject([{ id: 'planning', title: null }])
  })

  it('leaves out one event of an unknown shape and keeps the rest', async () => {
    serve(() => ({ body: makeEventsPage([{ id: 'odd' }, 7, eventNamed('fine')]) }))
    const { events, failures } = await google.listEvents([home], FIXTURE_NOW)
    expect(ids(events)).toEqual(['fine'])
    expect(failures).toEqual([])
  })

  it('follows every page', async () => {
    serve(({ url }) => {
      const page = Number(url.searchParams.get('pageToken') ?? 1)
      return {
        body: makeEventsPage([eventNamed(`page-${page}`)], {
          nextPageToken: page < 3 ? String(page + 1) : undefined,
        }),
      }
    })
    const { events } = await google.listEvents([home], FIXTURE_NOW)
    expect(ids(events)).toEqual(['page-1', 'page-2', 'page-3'])
    expect(calls).toHaveLength(3)
  })

  it('stops at the last page it will read, with what it has', async () => {
    serve(() => ({
      body: makeEventsPage([eventNamed(`page-${calls.length}`)], { nextPageToken: 'more' }),
    }))
    const { events, failures } = await google.listEvents([home], FIXTURE_NOW)
    expect(calls).toHaveLength(MAX_PAGES)
    expect(events).toHaveLength(MAX_PAGES)
    expect(failures).toEqual([])
  })

  it('keeps the pages before one that failed', async () => {
    serve(({ url }) =>
      url.searchParams.has('pageToken')
        ? { status: 500 }
        : { body: makeEventsPage([eventNamed('first')], { nextPageToken: '2' }) },
    )
    const { events, failures } = await google.listEvents([home], FIXTURE_NOW)
    expect(ids(events)).toEqual(['first'])
    expect(failures).toEqual([{ calendarIds: ['a'], connectionId: 'home', reason: 'failed' }])
  })

  it('reads at most 5 connections and 20 calendars, a few at a time', async () => {
    expect([MAX_CONNECTIONS, MAX_CALENDARS]).toEqual([5, 20])
    let open = 0
    let most = 0
    serve(async () => {
      most = Math.max(most, ++open)
      await new Promise((resolve) => setTimeout(resolve, 1))
      open--
      return { body: makeEventsPage([]) }
    })
    const connections = (count: number, calendars: number) =>
      Array.from({ length: count }, (_, at) => ({
        calendarIds: Array.from({ length: calendars }, (_, index) => `${at}-${index}`),
        id: `connection-${at}`,
      }))

    await google.listEvents(connections(6, 1), FIXTURE_NOW)
    expect(calls.map(({ calendarId }) => calendarId)).toEqual(['0-0', '1-0', '2-0', '3-0', '4-0'])

    calls = []
    await google.listEvents(connections(3, 9), FIXTURE_NOW)
    expect(calls).toHaveLength(20)
    expect(most).toBe(MAX_REQUESTS)
    expect(MAX_REQUESTS).toBeLessThanOrEqual(6)
  })

  it('asks nothing when there is nothing to ask for', async () => {
    serve(() => ({ status: 500 }))
    const nothing = { events: [], failures: [], gone: [] }
    expect(await google.listEvents([], FIXTURE_NOW)).toEqual(nothing)
    expect(await google.listEvents([{ calendarIds: [], id: 'home' }], FIXTURE_NOW)).toEqual(nothing)
    expect(calls).toEqual([])
    expect(getToken).not.toHaveBeenCalled()
  })
})

describe('a token Google refuses', () => {
  it('is replaced once, and the request made again', async () => {
    serve(({ token }) =>
      token.endsWith('fresh')
        ? { body: makeEventsPage([eventNamed('a')]) }
        : { body: makeGoogleError(401, 'authError', 'Invalid Credentials'), status: 401 },
    )
    const { events, failures } = await google.listEvents([home], FIXTURE_NOW)
    expect(ids(events)).toEqual(['a'])
    expect(failures).toEqual([])
    expect(calls.map(({ token }) => token)).toEqual([
      'Bearer secret-home-kept',
      'Bearer secret-home-fresh',
    ])
  })

  it.each([
    ['a 401', 401, makeGoogleError(401, 'authError', 'Invalid Credentials')],
    ['a 401 without a body', 401, ''],
    ['a 403 for a missing permission', 403, makeGoogleError(403, 'insufficientPermissions')],
    ['a 403 that is forbidden', 403, makeGoogleError(403, 'forbidden')],
    [
      'a 403 for a missing scope, in the newer shape',
      403,
      { error: { code: 403, details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] } },
    ],
  ])('needs reconnecting after %s twice, and is not tried again', async (_name, status, body) => {
    serve(() => ({ body, status }))
    const { events, failures } = await google.listEvents([home], FIXTURE_NOW)
    expect(events).toEqual([])
    expect(failures).toEqual([{ calendarIds: ['a'], connectionId: 'home', reason: 'reconnect' }])
    expect(calls).toHaveLength(2)
    expect(freshTokens()).toHaveLength(1)
  })

  it('is replaced once for all of a connection’s calendars and pages', async () => {
    serve(({ token, url }) =>
      token.endsWith('fresh')
        ? {
            body: makeEventsPage([], {
              nextPageToken: url.searchParams.has('pageToken') ? undefined : '2',
            }),
          }
        : { status: 401 },
    )
    const calendarIds = ['a', 'b', 'c', 'd', 'e', 'f']
    const { failures } = await google.listEvents([{ calendarIds, id: 'home' }], FIXTURE_NOW)
    expect(failures).toEqual([])
    expect(getToken).toHaveBeenCalledTimes(2)
    expect(freshTokens()).toHaveLength(1)
  })

  it('is not tried a third time when the new one is refused on a later page', async () => {
    serve(({ token, url }) =>
      token.endsWith('kept') || url.searchParams.has('pageToken')
        ? { status: 401 }
        : { body: makeEventsPage([eventNamed('a')], { nextPageToken: '2' }) },
    )
    const { events, failures } = await google.listEvents([home], FIXTURE_NOW)
    expect(ids(events)).toEqual(['a'])
    expect(failures).toMatchObject([{ reason: 'reconnect' }])
    expect(calls).toHaveLength(3)
    expect(freshTokens()).toHaveLength(1)
  })

  it('needs reconnecting when there is no token to be had', async () => {
    serve(() => ({ status: 401 }))
    getToken.mockResolvedValueOnce(null)
    const reconnect = [{ calendarIds: ['a'], connectionId: 'home', reason: 'reconnect' }]
    expect((await google.listEvents([home], FIXTURE_NOW)).failures).toEqual(reconnect)
    expect(calls).toEqual([])

    getToken.mockResolvedValueOnce('secret-old').mockResolvedValueOnce(null)
    expect((await google.listEvents([home], FIXTURE_NOW)).failures).toEqual(reconnect)
    expect(calls).toHaveLength(1)
  })

  it('has failed for now when asking for the token fails', async () => {
    serve(() => ({ body: makeEventsPage([eventNamed('b')]) }))
    getToken.mockRejectedValueOnce(new Error('secret-home'))
    const answer = await google.listEvents([home, work], FIXTURE_NOW)
    expect(ids(answer.events)).toEqual(['b'])
    expect(answer.failures).toEqual([
      { calendarIds: ['a'], connectionId: 'home', reason: 'failed' },
    ])
    expect(JSON.stringify(answer)).not.toContain('secret')
  })

  it('is not in the answer when the browser will not send it', async () => {
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
      throw new TypeError(JSON.stringify(init.headers))
    })
    const answer = await google.listEvents([home], FIXTURE_NOW)
    expect(answer.failures).toMatchObject([{ reason: 'failed' }])
    expect(JSON.stringify(answer)).not.toContain('secret')
  })
})

describe('what fails', () => {
  it.each([
    ['a 403 for too many requests', 403, makeGoogleError(403, 'rateLimitExceeded')],
    ['a 403 for one person’s too many', 403, makeGoogleError(403, 'userRateLimitExceeded')],
    ['a 403 for the quota', 403, makeGoogleError(403, 'quotaExceeded')],
    ['a 403 that says nothing', 403, ''],
    ['a 429', 429, makeGoogleError(429, 'rateLimitExceeded')],
    ['a 400', 400, makeGoogleError(400, 'timeRangeEmpty')],
    ['a 500', 500, makeGoogleError(500, 'backendError')],
    ['a 503', 503, '<html>'],
    ['an unknown shape', 200, { hello: 'there' }],
    ['a page of something else', 200, makeCalendarsPage()],
    ['items that are not a list', 200, makeEventsPage([], { items: {} })],
    ['text that is not JSON', 200, 'hello'],
  ])('%s has failed for now, and stops nothing else', async (_name, status, body) => {
    serve(({ calendarId }) =>
      calendarId === 'a' ? { body, status } : { body: makeEventsPage([eventNamed('b')]) },
    )
    const { events, failures } = await google.listEvents([home, work], FIXTURE_NOW)
    expect(ids(events)).toEqual(['b'])
    expect(failures).toEqual([{ calendarIds: ['a'], connectionId: 'home', reason: 'failed' }])
    expect(calls).toHaveLength(2)
    expect(freshTokens()).toEqual([])
  })

  it('takes a calendar with nothing in it for one', async () => {
    serve(() => ({ body: { accessRole: 'owner', kind: 'calendar#events' } }))
    expect((await google.listEvents([home], FIXTURE_NOW)).failures).toEqual([])
  })

  it('has failed for now without a network', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    expect((await google.listEvents([home], FIXTURE_NOW)).failures).toEqual([
      { calendarIds: ['a'], connectionId: 'home', reason: 'failed' },
    ])
  })

  it('has failed for now when Google does not answer in time', async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'fetch',
      (_url: string, { signal }: RequestInit) =>
        new Promise((_, reject) =>
          signal?.addEventListener('abort', () => reject(signal.reason as Error)),
        ),
    )
    const answer = google.listEvents([home], FIXTURE_NOW)
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)
    expect((await answer).failures).toMatchObject([{ reason: 'failed' }])
  })

  it('names a calendar that is gone, and keeps the connection’s others', async () => {
    serve(({ calendarId }) =>
      calendarId === 'old'
        ? { body: makeGoogleError(404, 'notFound', 'Not Found'), status: 404 }
        : { body: makeEventsPage([eventNamed('a')]) },
    )
    expect(
      await google.listEvents([{ calendarIds: ['old', 'a'], id: 'home' }], FIXTURE_NOW),
    ).toMatchObject({
      events: [{ id: 'a' }],
      failures: [],
      gone: [{ calendarId: 'old', connectionId: 'home' }],
    })
  })

  it('says once for a connection what failed, and reconnecting before a failure for now', async () => {
    serve(({ calendarId }) =>
      calendarId === 'a' ? { status: 500 } : calendarId === 'b' ? { status: 401 } : { body: {} },
    )
    const { failures } = await google.listEvents(
      [{ calendarIds: ['a', 'b', 'c'], id: 'home' }],
      FIXTURE_NOW,
    )
    expect(failures).toEqual([
      { calendarIds: ['a', 'b', 'c'], connectionId: 'home', reason: 'reconnect' },
    ])
  })
})

describe('listCalendars', () => {
  it('names the calendars of a connection, the person’s own first', async () => {
    serve(() => ({ body: makeCalendarsPage() }))
    expect(await google.listCalendars({ id: 'home' })).toEqual({
      calendars: [
        { id: 'person@example.com', name: 'person@example.com', primary: true },
        { id: 'holidays@example.com', name: 'Holidays in Canada', primary: false },
        { id: 'team@example.com', name: 'Team', primary: false },
      ],
      failure: null,
    })
    const { headers, url } = calls[0]!
    expect(url.origin + url.pathname).toBe(
      'https://www.googleapis.com/calendar/v3/users/me/calendarList',
    )
    expect(url.searchParams.get('fields')).toBe(
      'kind,nextPageToken,items(id,primary,summary,summaryOverride)',
    )
    expect(headers.get('authorization')).toBe('Bearer secret-home-kept')
  })

  it('follows the pages up to a bound, and leaves out a calendar of an unknown shape', async () => {
    serve(() => ({
      body: makeCalendarsPage([{ id: `c${calls.length}`, summary: 'C' }, { id: 3 }], {
        nextPageToken: 'more',
      }),
    }))
    const { calendars, failure } = await google.listCalendars({ id: 'home' })
    expect(calendars).toHaveLength(MAX_PAGES)
    expect(calls[1]!.url.searchParams.get('pageToken')).toBe('more')
    expect(failure).toBeNull()
  })

  it.each([
    [401, 'reconnect', 2],
    [404, 'failed', 1],
    [500, 'failed', 1],
  ])('says why it failed after a %i', async (status, failure, requests) => {
    serve(() => ({ status }))
    expect(await google.listCalendars({ id: 'home' })).toEqual({ calendars: [], failure })
    expect(calls).toHaveLength(requests)
  })
})
