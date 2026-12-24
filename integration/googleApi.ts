import { vi } from 'vitest'

import { makeEventsPage, makeGoogleEvent } from '../src/widgets/Calendar/fixtures.js'
import { keepOutOfLogs } from './logs.js'

const realFetch = globalThis.fetch

/** Google's own answers to the pages, which ask it for events with the tokens the server gave them. */
export function fakeGoogleApi() {
  const google = {
    /** The person has disconnected, so Google takes none of its tokens. */
    isEnded: false,
    isUp: true,
    /** The tokens it was asked with. */
    tokens: [] as string[],
  }
  keepOutOfLogs('Planning')
  vi.stubGlobal('fetch', async (address: string, init: RequestInit = {}) => {
    if (!String(address).startsWith('https://www.googleapis.com/')) return realFetch(address, init)
    if (!google.isUp) throw new TypeError('Failed to fetch')
    google.tokens.push(new Headers(init.headers).get('authorization')!)
    if (google.isEnded) return Response.json({}, { status: 401 })
    const soon = (minutes: number) => ({
      dateTime: new Date(Date.now() + minutes * 60_000).toISOString(),
    })
    const event = makeGoogleEvent({ end: soon(60), start: soon(30) })
    return Response.json(makeEventsPage([event]))
  })
  return google
}
