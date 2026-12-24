import { vi } from 'vitest'

import {
  makeCalendarsPage,
  makeEventsPage,
  makeGoogleEvent,
} from '../src/widgets/Calendar/fixtures.js'
import { keepOutOfLogs } from './logs.js'

const realFetch = globalThis.fetch

/** The id of a calendar that a colleague shares with the person, which is their address. */
export const COLLEAGUE = 'colleague@example.com'

/** Google's own answers to the pages, which ask it for events with the tokens the server gave them. */
export function fakeGoogleApi() {
  const google = {
    /** The person has disconnected, so Google takes none of its tokens. */
    isEnded: false,
    isUp: true,
    /** The tokens it was asked with. */
    tokens: [] as string[],
  }
  keepOutOfLogs('Offsite', 'Planning')
  vi.stubGlobal('fetch', async (address: string, init: RequestInit = {}) => {
    if (!String(address).startsWith('https://www.googleapis.com/')) return realFetch(address, init)
    if (!google.isUp) throw new TypeError('Failed to fetch')
    google.tokens.push(new Headers(init.headers).get('authorization')!)
    if (google.isEnded) return Response.json({}, { status: 401 })
    const { pathname } = new URL(address)
    if (pathname.endsWith('/calendarList')) {
      return Response.json(
        makeCalendarsPage([
          { id: 'home@example.com', primary: true, summary: 'home@example.com' },
          { id: COLLEAGUE, summary: 'Sam' },
        ]),
      )
    }
    const soon = (minutes: number) => ({
      dateTime: new Date(Date.now() + minutes * 60_000).toISOString(),
    })
    const summary = decodeURIComponent(pathname).includes(COLLEAGUE) ? 'Offsite' : 'Planning'
    const event = makeGoogleEvent({ end: soon(60), start: soon(30), summary })
    return Response.json(makeEventsPage([event]))
  })
  return google
}
