import * as v from 'valibot'
import { storage } from 'wxt/utils/storage'

import type { AccountClient, Session } from '@/account/account'
import { sameSession } from '@/account/session'
import { exclusively, type ItemStorage } from '@/storage/guard'
import type { CalendarEvent } from '@/widgets/Calendar/events'
import type { Reading } from '@/widgetSystem/source'

// Nothing it does not know is kept: a token must never be stored, whatever an answer has in it.
const ConnectionSchema = v.object({
  /** The address of the Google account. */
  account: v.string(),
  /** The secret that `calendarCode` takes. Null when the server cannot read it any more. */
  calendarKey: v.optional(v.nullable(v.string()), null),
  /** When the person last agreed to it at Google. */
  connected: v.optional(v.string()),
  created: v.string(),
  id: v.pipe(v.string(), v.minLength(1)),
  needsReconnect: v.boolean(),
})

/** A Connection, as the server lists it. */
export type ListedConnection = v.InferOutput<typeof ConnectionSchema>

const ListSchema = v.object({ connections: v.array(ConnectionSchema) })
const TimesSchema = v.record(v.string(), v.number())

const KeptSchema = v.object({
  /** The oldest first. */
  connections: v.array(ConnectionSchema),
  email: v.string(),
  /** Epoch ms at which the server last said what the list is. */
  readAt: v.number(),
  /** Those Google itself refused, though the server knew nothing of it, and when. */
  refused: TimesSchema,
  /** When a Connection was found to work again. */
  restored: TimesSchema,
  /** Goes up with each change this browser makes, so that a list read before it is told apart. */
  rev: v.number(),
})

/** The account's Connections as this browser last knew them. */
export type KeptConnections = v.InferOutput<typeof KeptSchema>

const ConnectingSchema = v.object({
  email: v.string(),
  /** The Connections there were before. */
  known: v.array(v.string()),
  until: v.number(),
  /** The id of the Widget it was begun from. */
  widget: v.string(),
})

/** A Google account that is being connected in another tab. */
export type Connecting = v.InferOutput<typeof ConnectingSchema>

const LinkSchema = v.nullable(v.pipe(v.string(), v.startsWith('https://')))
const EventShared = {
  calendarId: v.string(),
  connectionId: v.string(),
  id: v.string(),
  joinLink: LinkSchema,
  link: LinkSchema,
  place: v.nullable(v.string()),
  title: v.nullable(v.string()),
  uid: v.optional(v.nullable(v.string())),
}
const EventSchema = v.variant('allDay', [
  v.object({ ...EventShared, allDay: v.literal(false), end: v.number(), start: v.number() }),
  v.object({ ...EventShared, allDay: v.literal(true), end: v.string(), start: v.string() }),
])

/** The events read for a Widget. `behind` has the Connections whose events are from an earlier read. */
export type CalendarReading = { behind: Record<string, number>; events: CalendarEvent[] }

const ReadingSchema: v.GenericSchema<unknown, Reading<CalendarReading>> = v.object({
  data: v.object({ behind: TimesSchema, events: v.array(EventSchema) }),
  fetchedAt: v.number(),
})
const EventsSchema = v.object({ email: v.string(), readings: v.record(v.string(), v.unknown()) })

const parse = <T>(schema: v.GenericSchema<unknown, T>, value: unknown): T | null => {
  const parsed = v.safeParse(schema, value)
  return parsed.success ? parsed.output : null
}

export const parseConnections = (value: unknown) => parse(ListSchema, value)?.connections ?? null
export const parseReading = (value: unknown) => parse(ReadingSchema, value)

const CONNECTIONS = 'local:googleConnections'
const CONNECTING = 'local:googleConnecting'
const EVENTS = 'local:calendarEvents'

/** What this browser keeps of the account's Google calendars. Local, shared by its tabs, never synced. */
export function createGoogleStorage(store: ItemStorage = storage) {
  const connections = store.defineItem<unknown>(CONNECTIONS, { fallback: null })
  const connecting = store.defineItem<unknown>(CONNECTING, { fallback: null })
  const events = store.defineItem<unknown>(EVENTS, { fallback: null })

  const read = async (email: string): Promise<KeptConnections | null> => {
    const kept = parse(KeptSchema, await connections.getValue())
    return kept?.email === email ? kept : null
  }
  const readConnecting = async (email: string): Promise<Connecting | null> => {
    const begun = parse(ConnectingSchema, await connecting.getValue())
    return begun?.email === email && begun.until > Date.now() ? begun : null
  }
  const readingsOf = (raw: unknown, email: string): Record<string, unknown> => {
    const kept = parse(EventsSchema, raw)
    return kept?.email === email ? kept.readings : {}
  }

  return {
    /**
     * Writes what `update` makes of the Connections, with no other tab's change in between. Says
     * whether it did: not when `update` gives null, nor when the account is no longer the same.
     */
    change: (
      account: AccountClient,
      session: Session,
      update: (kept: KeptConnections | null) => KeptConnections | null,
    ): Promise<boolean> =>
      exclusively(CONNECTIONS, async () => {
        const next = update(await read(session.email))
        if (!next || !sameSession(await account.session(), session)) return false
        await connections.setValue(next)
        if (sameSession(await account.session(), session)) return true
        // Signed out as it was written, and that had cleared it before.
        if (await read(session.email)) await connections.removeValue()
        return false
      }),
    clear: async () => {
      await connections.removeValue()
      await connecting.removeValue()
      await events.removeValue()
    },
    connecting: {
      begin: (value: Connecting) => connecting.setValue(value),
      end: () => connecting.removeValue(),
      read: readConnecting,
      /** Ends it and gives it, to one tab alone, when `isDone` says so. */
      take: (email: string, isDone: (begun: Connecting) => boolean): Promise<Connecting | null> =>
        exclusively(CONNECTING, async () => {
          const begun = await readConnecting(email)
          if (!begun || !isDone(begun)) return null
          await connecting.removeValue()
          return begun
        }),
    },
    events: {
      /** As `change`: `isStill` is asked before it writes and after. */
      change: (
        email: string,
        isStill: () => Promise<boolean>,
        update: (readings: Record<string, unknown>) => Record<string, unknown> | null,
      ): Promise<void> =>
        exclusively(EVENTS, async () => {
          const readings = update(readingsOf(await events.getValue(), email))
          if (!readings || !(await isStill())) return
          await events.setValue({ email, readings })
          if (!(await isStill())) await events.removeValue()
        }),
      read: async (email: string, key: string): Promise<Reading<CalendarReading> | null> =>
        parseReading(readingsOf(await events.getValue(), email)[key]),
      watch: (
        email: string,
        key: string,
        onChange: (reading: Reading<CalendarReading> | null) => void,
      ) =>
        events.watch((next, previous) => {
          const reading = parseReading(readingsOf(next, email)[key])
          const before = parseReading(readingsOf(previous, email)[key])
          if (reading?.fetchedAt !== before?.fetchedAt) onChange(reading)
        }),
    },
    read,
    watch: (callback: () => void) => connections.watch(callback),
  }
}
