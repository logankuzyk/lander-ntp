import { useEffect, useState } from 'preact/hooks'

import type { GoogleState } from '@/google/client'
import { createFakeGoogle, makeConnection } from '@/google/fake'
import type { Layout, Slot } from '@/layout/slots'
import type { WidgetSize } from '@/widgetSystem/definition'
import { OptionsPopoverProvider, useOptionsPopover } from '@/widgetSystem/useOptionsPopover'
import { WidgetBox } from '@/widgetSystem/WidgetBox'

import { type CalendarOptions, createCalendarDefinition } from './definition'
import type { CalendarEvent } from './events'

/** A Wednesday morning, on whatever device. */
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 9, 7 + day, hour, minute).getTime()
export const STORY_NOW = at(0, 9)

const shared = {
  calendarId: 'primary',
  connectionId: 'home',
  joinLink: null,
  link: 'https://www.google.com/calendar/event?eid=bWFkZS11cA',
  place: null,
}
const MEET = 'https://meet.google.com/aaa-bbbb-ccc'

export const makeTimedEvent = (
  title: string | null,
  start: number,
  end: number,
  overrides: Partial<CalendarEvent & { allDay: false }> = {},
): CalendarEvent => ({
  ...shared,
  allDay: false,
  end,
  id: `${title} ${start}`,
  start,
  title,
  ...overrides,
})

/** A day of October 2026, or some. `end` is the day after the last. */
export const makeAllDayEvent = (title: string, start: number, end = start + 1): CalendarEvent => ({
  ...shared,
  allDay: true,
  end: `2026-10-${String(end).padStart(2, '0')}`,
  id: `${title} ${start}`,
  start: `2026-10-${String(start).padStart(2, '0')}`,
  title,
})

const FEW = [
  makeTimedEvent('Planning', at(0, 10), at(0, 10, 30), { joinLink: MEET }),
  makeTimedEvent('Lunch with Sam', at(0, 13), at(0, 14), { place: '100 Example Street' }),
  makeTimedEvent('Design review', at(1, 9), at(1, 9, 30), { joinLink: MEET }),
]
const JOINABLE = [
  makeTimedEvent('Stand-up', at(0, 8, 45), at(0, 9, 15), { joinLink: MEET }),
  makeTimedEvent('Planning', at(0, 9, 5), at(0, 9, 30), { joinLink: MEET }),
  makeTimedEvent('Lunch with Sam', at(0, 13), at(0, 14), { place: '100 Example Street' }),
]
const MANY = [
  makeAllDayEvent('Conference', 6, 9),
  ...JOINABLE,
  makeTimedEvent(
    'Design review with a title that is far too long to fit on one line of the Widget',
    at(1, 9),
    at(1, 9, 30),
  ),
  makeTimedEvent(null, at(1, 15), at(1, 16)),
  makeAllDayEvent('Day off', 9),
  makeTimedEvent('Dinner', at(3, 18, 30), at(3, 21)),
  makeAllDayEvent('Thanksgiving', 12),
  makeTimedEvent('Planning', at(7, 10), at(7, 10, 30)),
  makeTimedEvent('The eleventh, which is not shown', at(7, 11), at(7, 12)),
]

export const EVENTS = { few: FEW, joinable: JOINABLE, many: MANY, none: [] }

const WORK = makeConnection({ account: 'person@work.example', id: 'work' })
const TROUBLED = { ...WORK, needsReconnect: true }
const BOTH: CalendarOptions['calendars'] = [
  { calendar: 'primary', connection: 'home' },
  { calendar: 'primary', connection: 'work' },
]

/** What the account and its Google accounts are like. */
const SCENES = {
  choose: { options: { calendars: [] }, state: {} },
  connect: { options: {}, state: { connections: [] } },
  oneFailed: {
    options: { calendars: BOTH },
    state: { connections: [makeConnection(), TROUBLED] },
  },
  paused: { options: {}, state: { plan: 'paused' } },
  pausedOnOffer: { options: {}, state: { isOnOffer: true, plan: 'paused' } },
  ready: { options: {}, state: {} },
  reconnect: { options: {}, state: { connections: [TROUBLED] } },
  signedOut: { options: {}, state: { connections: null, email: null, plan: null } },
  two: { options: { calendars: BOTH }, state: { connections: [makeConnection(), WORK] } },
} satisfies Record<string, { options: Partial<CalendarOptions>; state: Partial<GoogleState> }>

type CalendarStoryProps = {
  events?: 'failed' | 'loading' | keyof typeof EVENTS
  hour12?: boolean
  /** Whether its options are open beside it. */
  isOpen?: boolean
  options?: Partial<CalendarOptions>
  scene?: keyof typeof SCENES
  size?: WidgetSize
  slot?: Slot
}

/** A Calendar in its box, on a day that is always the same. */
export function CalendarStory({
  events = 'few',
  hour12 = false,
  isOpen = false,
  options: given,
  scene = 'ready',
  size,
  slot = 'top-left',
}: CalendarStoryProps) {
  const { options: own, state } = SCENES[scene]
  const [definition] = useState(() => {
    const read = events === 'failed' ? null : events === 'loading' ? events : EVENTS[events]
    const { google } = createFakeGoogle({ events: read, state })
    return createCalendarDefinition(google, () => STORY_NOW)
  })
  const options = { ...own, ...given }
  const page = { hour12 }
  const box = (
    <WidgetBox
      definition={definition}
      id="calendar-story"
      options={options}
      page={page}
      size={size}
      slot={slot}
    />
  )
  if (!isOpen) return box
  const placed = { id: 'calendar-story', options, slot, type: definition.type }
  const layout: Layout = {
    extra: {},
    readOnly: false,
    widgets: [{ definition, kind: 'known', options, placed }],
  }
  return (
    <OptionsPopoverProvider
      commit={() => undefined}
      layout={layout}
      loaded
      onOpen={() => undefined}
      onPageValueChange={() => undefined}
      otherOpen={false}
      page={page}
    >
      <OpenOptions />
      {box}
    </OptionsPopoverProvider>
  )
}

function OpenOptions() {
  const { open } = useOptionsPopover()
  useEffect(() => open('calendar-story'), [open])
  return null
}
