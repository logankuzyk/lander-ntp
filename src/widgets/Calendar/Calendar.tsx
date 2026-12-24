import { useEffect, useMemo, useState } from 'preact/hooks'

import type { GoogleResult } from '@/google/client'
import { googleWords as w } from '@/google/copy'

import { type CalendarEvent, canJoin, eventsByDay } from './events'
import { endOf, headingOf, isToday, nextMoment, timeOf } from './moments'

type CalendarProps = {
  /** How many events at most. */
  atMost: number
  clock?: () => number
  events: readonly CalendarEvent[]
  hour12: boolean
  /** Has the person choose the Google account again. */
  onReconnect: () => Promise<GoogleResult>
  /** The addresses of the Google accounts that have to be connected again. */
  reconnect: readonly string[]
  showJoin: boolean
  showTitles: boolean
}

/** The time, brought up to date when something shown changes and not each second. */
function useNow(events: readonly CalendarEvent[], clock: () => number): number {
  const [now, setNow] = useState(clock)

  useEffect(() => {
    const update = () => setNow(clock())
    update()
    // A device that slept has a timer that is late.
    document.addEventListener('visibilitychange', update)
    window.addEventListener('focus', update)
    return () => {
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('focus', update)
    }
  }, [clock, events])

  useEffect(() => {
    const next = nextMoment(events, now)
    // A timer can be a little early.
    const timer = setTimeout(() => setNow(Math.max(clock(), next)), Math.max(0, next - clock()))
    return () => clearTimeout(timer)
  }, [clock, events, now])

  return now
}

/** The next events, a line each, with the later days under a heading. */
export function Calendar({
  atMost,
  clock = Date.now,
  events,
  hour12,
  onReconnect,
  reconnect,
  showJoin,
  showTitles,
}: CalendarProps) {
  const now = useNow(events, clock)
  const days = useMemo(() => {
    let left = atMost
    return eventsByDay([...events], now)
      .map(({ day, events: all }) => {
        const shown = all.slice(0, left)
        left -= shown.length
        return { day, events: shown }
      })
      .filter(({ events: shown }) => shown.length > 0)
  }, [atMost, events, now])

  return (
    <section aria-label="Google Calendar" class="calendar">
      {days.length === 0 && <p class="calendar__empty">{w('empty')}</p>}
      {days.map(({ day, events: shown }) => {
        const heading = isToday(day, now) ? null : headingOf(day, now, w('tomorrow'))
        return (
          <div class="calendar__day" key={day}>
            {heading !== null && <h3 class="calendar__heading">{heading}</h3>}
            <ul aria-label={heading ?? w('today')} class="calendar__events">
              {shown.map((event) => (
                <Event
                  event={event}
                  hour12={hour12}
                  key={`${event.connectionId} ${event.calendarId} ${event.id} ${event.start}`}
                  now={now}
                  showJoin={showJoin}
                  showTitle={showTitles}
                />
              ))}
            </ul>
          </div>
        )
      })}
      {reconnect.map((account) => (
        <Reconnect account={account} key={account} onReconnect={onReconnect} />
      ))}
    </section>
  )
}

function Event({
  event,
  hour12,
  now,
  showJoin,
  showTitle,
}: {
  event: CalendarEvent
  hour12: boolean
  now: number
  showJoin: boolean
  showTitle: boolean
}) {
  const time = timeOf(event, now, hour12, { allDay: w('allDay'), now: w('now') })
  const title = (showTitle && event.title) || w('busy')
  const end = endOf(event, hour12)
  const more = [
    showTitle && title,
    end && w('until', { time: end }),
    showTitle && event.place,
  ].filter(Boolean)
  const name = { class: 'calendar__title', title: more.join('\n') || undefined }
  return (
    <li class="calendar__event">
      <span class="calendar__time">{time}</span>
      {event.link ? (
        <a {...name} href={event.link} rel="noopener noreferrer" target="_blank">
          {title}
        </a>
      ) : (
        <span {...name}>{title}</span>
      )}
      {showJoin && event.joinLink && canJoin(event, now) && (
        <a
          aria-label={w('join.event', { time, title })}
          class="calendar__join"
          href={event.joinLink}
          rel="noopener noreferrer"
          target="_blank"
        >
          {w('join')}
        </a>
      )}
    </li>
  )
}

function Reconnect({
  account,
  onReconnect,
}: {
  account: string
  onReconnect: () => Promise<GoogleResult>
}) {
  const [error, setError] = useState('')
  const reconnect = async () => {
    setError('')
    const result = await onReconnect()
    if (!result.ok) setError(w(`error.${result.error}`))
  }
  return (
    <div class="calendar__reconnect">
      <button class="settings__link" onClick={() => void reconnect()} type="button">
        {w('reconnect', { account })}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
