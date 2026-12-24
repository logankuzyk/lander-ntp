import { h } from 'preact'

import { openSignIn } from '@/account/openSignIn'
import { openUpgrade } from '@/components/UpgradeDialog/UpgradeDialog'
import { google as pageGoogle, useGoogle } from '@/google'
import { calendarsToRead, type ChosenCalendar, eventsKey } from '@/google/chosen'
import type { Connection, Google, GoogleState } from '@/google/client'
import { googleWords as w } from '@/google/copy'
import type { CalendarReading } from '@/google/storage'
import type {
  CalendarsControlProps,
  SourceQuery,
  WidgetDefinition,
  WidgetViewProps,
} from '@/widgetSystem/definition'
import type { Need } from '@/widgetSystem/needs'
import type { Source } from '@/widgetSystem/source'

import { Calendar } from './Calendar'
import { CalendarsControl } from './CalendarsControl'

export type CalendarOptions = {
  atMost: '1' | '10' | '3' | '5'
  /** Null until the person has chosen: the main calendar of the first Google account. */
  calendars: ChosenCalendar[] | null
  showJoin: boolean
  showTitles: boolean
}

/** The id that is stored. */
export const CALENDAR = 'calendar'

export const EVENTS_AGE_MS = 5 * 60_000
/** The events of a week were read, so they are some use offline for a while. */
const EVENTS_STALE_MS = 3 * 24 * 60 * 60_000
const EVENTS_RETRY_MS = 60_000

/** The Google accounts of these options that have to be connected again. */
const troubled = ({ calendars }: CalendarOptions, connections: readonly Connection[]) => {
  const used = calendarsToRead(calendars, connections).map(({ id }) => id)
  return connections.filter(({ id, needsReconnect }) => needsReconnect && used.includes(id))
}

export function createCalendarDefinition(
  google: Google,
  clock: () => number = Date.now,
): WidgetDefinition<CalendarOptions, CalendarReading, readonly Connection[]> {
  /** Answers at once when it can. What is not known yet leaves a need met: the box then says so. */
  const need =
    (met: (state: GoogleState, options: CalendarOptions) => boolean) =>
    (options: CalendarOptions) =>
      google.state.isKnown
        ? met(google.state, options)
        : google.whenKnown().then(() => met(google.state, options))

  let refusal = ''
  const connect = {
    kind: 'ask' as const,
    run: async (id = '') => {
      const result = await google.connect(id)
      refusal = result.ok ? '' : w(`error.${result.error}`)
      return result.ok
    },
  }
  const refusalText = () => refusal

  const needs: Need<CalendarOptions>[] = [
    {
      action: { kind: 'ask', run: openSignIn },
      id: 'account',
      label: w('setup.signIn'),
      met: need(({ email }) => email !== null),
    },
    {
      action: { kind: 'ask', run: () => openUpgrade('calendar') },
      id: 'upgrade',
      label: w('setup.upgrade'),
      met: need(({ isOnOffer, plan }) => plan === null || plan === 'on' || !isOnOffer),
    },
    {
      // With nothing on offer there is only the chance that it was paid for meanwhile.
      action: { kind: 'ask', run: () => google.checkPlan() },
      id: 'plan',
      label: w('setup.plan'),
      met: need(({ plan }) => plan === null || plan === 'on'),
      refusalText: w('setup.plan.none'),
    },
    {
      action: connect,
      id: 'connection',
      label: w('setup.connect'),
      met: need(({ connections }) => connections === null || connections.length > 0),
      refusalText,
    },
    {
      action: connect,
      id: 'reconnect',
      label: w('setup.reconnect'),
      met: need(({ connections }, options) => {
        const used = calendarsToRead(options.calendars, connections ?? [])
        return used.length === 0 || troubled(options, connections ?? []).length < used.length
      }),
      refusalText,
    },
    {
      action: { kind: 'option', option: 'calendars' },
      id: 'calendars',
      label: w('setup.choose'),
      met: need(
        ({ connections }, { calendars }) =>
          connections === null || calendarsToRead(calendars, connections).length > 0,
      ),
    },
  ]

  const source: Source<CalendarReading> = {
    cache: google.events,
    maxAgeMs: EVENTS_AGE_MS,
    maxStaleMs: EVENTS_STALE_MS,
    retryMs: EVENTS_RETRY_MS,
  }

  /** It runs once the needs are met. What is still not known is asked for first, and gives no reading. */
  function useCalendarQuery({
    calendars,
  }: CalendarOptions): SourceQuery<CalendarReading, readonly Connection[]> {
    const { connections, email, plan } = useGoogle(google)
    const first = (key: string, ask: () => Promise<unknown>) => ({
      context: [],
      query: { fetch: () => ask().then(() => null), key },
    })
    if (email === null) return { context: [], query: null }
    if (plan === null) return first('plan', google.checkPlan)
    if (connections === null) return first('connections', google.refresh)
    const key = eventsKey(email, calendars, connections)
    return { context: connections, query: { fetch: () => google.readEvents(key), key } }
  }

  return {
    messages: { failed: w('failed'), loading: w('loading') },
    name: 'Google Calendar',
    needs,
    options: [
      {
        Control: (props: CalendarsControlProps) => h(CalendarsControl, { ...props, google }),
        control: 'calendars',
        default: null,
        id: 'calendars',
        label: w('options.calendars'),
        needs: ['account', 'upgrade', 'plan'],
      },
      {
        choices: ['1', '3', '5', '10'].map((value) => ({ label: value, value })),
        control: 'choice',
        default: '3',
        id: 'atMost',
        label: w('options.atMost'),
      },
      { control: 'switch', default: true, id: 'showTitles', label: w('options.showTitles') },
      { control: 'switch', default: true, id: 'showJoin', label: w('options.showJoin') },
      { control: 'switch', id: 'hour12', invert: true, label: '24-hour time', shared: 'hour12' },
    ],
    plus: true,
    source: { source, useQuery: useCalendarQuery },
    type: CALENDAR,
    View: ({
      context,
      id = '',
      options,
      page,
      reading,
    }: WidgetViewProps<CalendarOptions, CalendarReading, readonly Connection[]>) =>
      h(Calendar, {
        atMost: Number(options.atMost),
        clock,
        events: reading.events,
        hour12: page.hour12,
        onReconnect: () => google.connect(id),
        reconnect: troubled(options, context).map(({ account }) => account),
        showJoin: options.showJoin,
        showTitles: options.showTitles,
      }),
  }
}

export const calendarDefinition = createCalendarDefinition(pageGoogle)
