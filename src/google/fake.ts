import type { ReadingCache } from '@/widgetSystem/source'

import type { Connection, Google, GoogleResult, GoogleState } from './client'
import type { CalendarReading } from './storage'

export const makeConnection = (overrides: Partial<Connection> = {}): Connection => ({
  account: 'person@example.com',
  id: 'home',
  needsReconnect: false,
  restored: 0,
  ...overrides,
})

const paid: GoogleState = {
  connections: [makeConnection()],
  email: 'person@example.com',
  isKnown: true,
  isOnOffer: false,
  plan: 'on',
}

type FakeOptions = {
  /** The calendars of every Connection, or that they cannot be had. */
  calendars?: { id: string; name: string; primary: boolean }[] | null
  /** What connecting comes to. */
  connected?: GoogleResult
  /** The events there are, `loading` while they never come, or null when they cannot be had. */
  events?: 'loading' | CalendarReading['events'] | null
  state?: Partial<GoogleState>
}

/** Google for stories and tests: an account that pays, with nothing stored and no request made. */
export function createFakeGoogle({
  calendars = [
    { id: 'person@example.com', name: 'person@example.com', primary: true },
    { id: 'team@example.com', name: 'Team', primary: false },
    { id: 'holidays@example.com', name: 'Holidays in Canada', primary: false },
  ],
  connected = { ok: true },
  events = [],
  state: given,
}: FakeOptions = {}) {
  let state: GoogleState = { ...paid, ...given }
  const listeners = new Set<() => void>()
  const calls = { connect: [] as string[], disconnect: [] as string[] }
  const cache: ReadingCache<CalendarReading> = {
    get: async () =>
      Array.isArray(events) ? { data: { behind: {}, events }, fetchedAt: Date.now() } : null,
    set: async () => {},
    watch: () => () => {},
  }
  const google: Google = {
    checkPlan: async () => state.plan === 'on',
    connect: async (widget) => {
      calls.connect.push(widget)
      return connected
    },
    disconnect: async (id) => {
      calls.disconnect.push(id)
      set({ connections: state.connections?.filter((one) => one.id !== id) ?? null })
      return { ok: true }
    },
    events: { ...cache, prune: async () => {} } as Google['events'],
    listCalendars: async () => ({
      calendars: calendars ?? [],
      failure: calendars ? null : 'failed',
    }),
    readEvents: () =>
      events === 'loading'
        ? new Promise(() => {})
        : Promise.resolve(events && { behind: {}, events }),
    refresh: async () => state.connections !== null,
    get state() {
      return state
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    whenKnown: async () => {},
  }
  const set = (next: Partial<GoogleState>) => {
    state = { ...state, ...next }
    listeners.forEach((listener) => listener())
  }
  return { calls, google, set }
}
