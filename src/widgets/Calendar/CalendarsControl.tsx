import { useEffect, useId, useRef, useState } from 'preact/hooks'

import { useGoogle } from '@/google'
import { type ChosenCalendar, chosenCalendars, MAIN } from '@/google/chosen'
import type { Connection, Google, GoogleResult } from '@/google/client'
import { googleWords as w } from '@/google/copy'
import type { CalendarsControlProps } from '@/widgetSystem/definition'

import { type FailureReason, MAX_CALENDARS, MAX_CONNECTIONS } from './googleCalendar'

type Listed = { calendars: { id: string; name: string }[]; failure: FailureReason | null }

/**
 * The calendars of each Google account, to tick, and connecting and disconnecting accounts. A change
 * is made on the calendars that are ticked now, so the main calendar that nobody chose is kept.
 */
export function CalendarsControl({
  disabled,
  google,
  onChange,
  value,
  widgetId = '',
}: CalendarsControlProps & { google: Google }) {
  const { connections } = useGoogle(google)
  const [error, setError] = useState('')
  const [isUnread, setIsUnread] = useState(false)
  const connectButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    let active = true
    void google.refresh().then((isRead) => active && setIsUnread(!isRead))
    return () => {
      active = false
    }
  }, [google])

  const run = async (work: () => Promise<GoogleResult>): Promise<boolean> => {
    setError('')
    const result = await work()
    if (!result.ok) setError(w(`error.${result.error}`))
    return result.ok
  }
  const connect = () => void run(() => google.connect(widgetId))
  const disconnect = async (id: string) => {
    // Its button goes with it.
    if (await run(() => google.disconnect(id))) connectButton.current?.focus()
  }

  const ticked = chosenCalendars(value, connections ?? [])
  const tick = (one: ChosenCalendar, isTicked: boolean) =>
    onChange(isTicked ? [...ticked, one] : ticked.filter((other) => !isSame(other, one)))
  const isFull = ticked.length >= MAX_CALENDARS

  return (
    <div class="calendars">
      {/* Focus comes here first, and not to the button that disconnects an account. */}
      <h3 data-focus-first tabIndex={-1}>
        {w('options.calendars')}
      </h3>
      {connections === null && (
        <p class="settings__note" role="status">
          {w(isUnread ? 'accounts.unread' : 'calendars.loading')}
        </p>
      )}
      {connections?.map((connection) => (
        <Account
          connection={connection}
          disabled={disabled}
          google={google}
          isFull={isFull}
          key={`${connection.id} ${connection.restored}`}
          onDisconnect={() => void disconnect(connection.id)}
          onReconnect={connect}
          onTick={(calendar, isTicked) => tick({ calendar, connection: connection.id }, isTicked)}
          ticked={ticked
            .filter((one) => one.connection === connection.id)
            .map(({ calendar }) => calendar)}
        />
      ))}
      {isFull && <p class="settings__note">{w('calendars.full')}</p>}
      {connections && connections.length >= MAX_CONNECTIONS ? (
        <p class="settings__note">{w('accounts.full')}</p>
      ) : (
        <button
          class="settings__link"
          disabled={disabled || connections === null}
          onClick={connect}
          ref={connectButton}
          type="button"
        >
          {w(connections?.length ? 'accounts.another' : 'accounts.connect')}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}

const isSame = (one: ChosenCalendar, other: ChosenCalendar) =>
  one.calendar === other.calendar && one.connection === other.connection

function Account({
  connection: { account, id, needsReconnect },
  disabled,
  google,
  isFull,
  onDisconnect,
  onReconnect,
  onTick,
  ticked,
}: {
  connection: Connection
  disabled: boolean
  google: Google
  isFull: boolean
  onDisconnect: () => void
  onReconnect: () => void
  onTick: (calendar: string, isTicked: boolean) => void
  ticked: readonly string[]
}) {
  const nameId = useId()
  const [listed, setListed] = useState<Listed | null>(null)
  const [tries, setTries] = useState(0)

  useEffect(() => {
    if (needsReconnect) return
    let active = true
    setListed(null)
    void google.listCalendars(id).then(({ calendars, failure }) => {
      if (!active) return
      setListed({
        calendars: calendars.map(({ id: own, name, primary }) => ({
          id: primary ? MAIN : own,
          name,
        })),
        failure,
      })
    })
    return () => {
      active = false
    }
  }, [google, id, needsReconnect, tries])

  // One that is ticked and gone can still be unticked, once the whole list is known.
  const gone = listed?.failure
    ? []
    : ticked.filter((calendar) => listed?.calendars.every((one) => one.id !== calendar))
  const calendars = [
    ...(listed?.calendars ?? []),
    ...(listed ? gone : []).map((calendar) => ({ id: calendar, name: w('calendars.gone') })),
  ]

  return (
    <div aria-labelledby={nameId} class="calendars__account" role="group">
      <div class="calendars__header">
        <span id={nameId}>{account}</span>
        <button
          aria-label={w('accounts.disconnect.account', { account })}
          class="settings__link"
          disabled={disabled}
          onClick={onDisconnect}
          type="button"
        >
          {w('accounts.disconnect')}
        </button>
      </div>
      {needsReconnect ? (
        <button
          aria-label={w('accounts.reconnect.account', { account })}
          class="settings__link"
          disabled={disabled}
          onClick={onReconnect}
          type="button"
        >
          {w('accounts.reconnect')}
        </button>
      ) : (
        <>
          {listed === null && (
            <p class="settings__note" role="status">
              {w('calendars.loading')}
            </p>
          )}
          {calendars.map((calendar) => {
            const isTicked = ticked.includes(calendar.id)
            return (
              <label class="calendars__calendar" key={calendar.id}>
                <input
                  checked={isTicked}
                  disabled={disabled || (isFull && !isTicked)}
                  onChange={(event) => onTick(calendar.id, event.currentTarget.checked)}
                  type="checkbox"
                />
                <span title={calendar.name}>{calendar.name}</span>
              </label>
            )
          })}
          {listed?.failure && (
            <>
              <p class="settings__note" role="status">
                {w('calendars.failed')}
              </p>
              <button
                class="settings__link"
                onClick={() => setTries((count) => count + 1)}
                type="button"
              >
                {w('calendars.retry')}
              </button>
            </>
          )}
        </>
      )}
    </div>
  )
}
