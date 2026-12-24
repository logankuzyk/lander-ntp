import { useEffect, useRef } from 'preact/hooks'

import { google as pageGoogle, useGoogle } from '@/google'
import { type ChosenCalendar, chosenCalendars, eventsKey, MAIN } from '@/google/chosen'
import type { GoogleClient, GoogleState } from '@/google/client'
import { type Layout, setOptions } from '@/layout/slots'
import { recheckAll } from '@/widgetSystem/needs'
import { readOptions, writeOptions } from '@/widgetSystem/options'

import { CALENDAR, calendarDefinition, type CalendarOptions } from './definition'
import { MAX_CALENDARS } from './googleCalendar'

const calendarsIn = (layout: Layout) =>
  layout.widgets.flatMap((widget) =>
    widget.kind === 'known' && widget.placed.type === CALENDAR
      ? [
          {
            id: widget.placed.id,
            options: readOptions<CalendarOptions>(calendarDefinition, widget.placed.options),
            stored: widget.placed.options,
          },
        ]
      : [],
  )

/** The keys of the events the Layout's Calendars use, or null while that cannot be told. */
function eventsInUse(layout: Layout, { connections, email }: GoogleState): string[] | null {
  const calendars = calendarsIn(layout)
  if (calendars.length === 0) return []
  if (email === null || connections === null) return null
  return [
    ...new Set(calendars.map(({ options }) => eventsKey(email, options.calendars, connections))),
  ]
}

/** What to tick once Google accounts were connected from a Widget: their main calendars as well. */
function withMains(
  chosen: CalendarOptions['calendars'],
  { added, known }: { added: string[]; known: string[] },
): ChosenCalendar[] | null {
  // The first account's main calendar is what a Calendar shows by itself.
  if (chosen === null && known.length === 0 && added.length === 1) return null
  const all = [...known, ...added].map((id) => ({ id }))
  return [
    ...(chosen === null && known.length === 0 ? [] : chosenCalendars(chosen, all)),
    ...added.map((connection) => ({ calendar: MAIN, connection })),
  ].slice(0, MAX_CALENDARS)
}

type Options = {
  commit: (next: Layout) => unknown
  /** Whether the stored settings and Layout have both arrived. */
  loaded: boolean
  /** Whether a newer version wrote either, so that what is in use cannot be told. */
  readOnly: boolean
}

/**
 * What the page does for its Calendars: it has their Connections kept up to date while there is one,
 * ticks the main calendar of an account that was connected from one of them, and forgets the events
 * that none of them uses.
 */
export function useCalendars(
  layout: Layout,
  { commit, loaded, readOnly }: Options,
  google: GoogleClient = pageGoogle,
): void {
  const state = useGoogle(google)
  const latest = useRef({ commit, layout })
  latest.current = { commit, layout }

  useEffect(() => {
    // Before it starts, so that what it finds is heard of.
    const unsubscribe = google.subscribe(recheckAll)
    const stop = google.start()
    return () => {
      stop()
      unsubscribe()
    }
  }, [google])

  const hasCalendar = loaded && calendarsIn(layout).length > 0
  useEffect(() => (hasCalendar ? google.watch() : undefined), [google, hasCalendar])

  const inUse = loaded && !readOnly ? eventsInUse(layout, state) : null
  const signature = inUse && JSON.stringify([...inUse].sort())
  useEffect(() => {
    if (signature === null) return
    google.events.prune(JSON.parse(signature) as string[]).catch(() => undefined)
  }, [google, signature])

  const canTick = hasCalendar && !readOnly
  useEffect(() => {
    if (!canTick || !state.connections) return
    void google.takeConnected().then((connected) => {
      if (!connected) return
      const { commit: save, layout: current } = latest.current
      const calendar = calendarsIn(current).find(({ id }) => id === connected.widget)
      const calendars = calendar && withMains(calendar.options.calendars, connected)
      if (!calendar || !calendars) return
      const next = writeOptions(calendarDefinition, calendar.stored, { calendars })
      const changed = setOptions({ layout: current, readOnly: false }, calendar.id, next)
      if (changed.ok) save(changed.layout)
    })
  }, [canTick, google, state.connections])
}
