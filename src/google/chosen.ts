import { type ConnectionCalendars, MAX_CALENDARS } from '@/widgets/Calendar/googleCalendar'

import type { Connection } from './client'

/** Google's own name for the main calendar of an account, which keeps its address out of the Layout. */
export const MAIN = 'primary'

/** A Google calendar that was ticked: `MAIN`, or its `calendarCode`. Never its id. */
export type ChosenCalendar = { calendar: string; connection: string }

/**
 * The ticked calendars of the Connections there are. With nothing chosen yet (null) that is the main
 * calendar of the first Google account.
 */
export function chosenCalendars(
  chosen: readonly ChosenCalendar[] | null,
  connections: readonly Pick<Connection, 'id'>[],
): ChosenCalendar[] {
  const first = connections[0]
  if (chosen === null) return first ? [{ calendar: MAIN, connection: first.id }] : []
  return chosen.filter(({ connection }) => connections.some(({ id }) => id === connection))
}

/** The same, by Connection, as they are read. */
export function calendarsToRead(
  chosen: readonly ChosenCalendar[] | null,
  connections: readonly Pick<Connection, 'id'>[],
): ConnectionCalendars[] {
  const ticked = chosenCalendars(chosen, connections).slice(0, MAX_CALENDARS)
  return connections
    .map(({ id }) => ({
      calendarIds: [
        ...new Set(ticked.filter((one) => one.connection === id).map(({ calendar }) => calendar)),
      ],
      id,
    }))
    .filter(({ calendarIds }) => calendarIds.length > 0)
}

/** What the events are kept under: whose they are, and what was read for them. */
export type EventsQuery = {
  email: string
  read: (ConnectionCalendars & { restored: number })[]
}

/** The same calendars have the same key, except once a Connection works again: then they are read anew. */
export function eventsKey(
  email: string,
  chosen: readonly ChosenCalendar[] | null,
  connections: readonly Connection[],
): string {
  const read = calendarsToRead(chosen, connections).map(({ calendarIds, id }) => ({
    calendarIds: [...calendarIds].sort(),
    id,
    restored: connections.find((one) => one.id === id)?.restored ?? 0,
  }))
  return JSON.stringify({ email, read } satisfies EventsQuery)
}

export function parseEventsKey(key: string): EventsQuery | null {
  try {
    return JSON.parse(key) as EventsQuery
  } catch {
    return null
  }
}
