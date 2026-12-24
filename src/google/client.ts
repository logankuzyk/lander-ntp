import * as v from 'valibot'
import { browser } from 'wxt/browser'

import type { AccountClient, Session } from '@/account/account'
import config from '@/account/config'
import { sameSession } from '@/account/session'
import { getPaidSwitch } from '@/billing/offer'
import { capabilities, type Capabilities } from '@/billing/shared/capabilities'
import { createBillingStorage, isRecord } from '@/billing/storage'
import { manifestCache } from '@/photos/storage'
import type { ItemStorage } from '@/storage/guard'
import {
  type CalendarsAnswer,
  type ConnectionCalendars,
  createGoogleCalendar,
  type GetToken,
} from '@/widgets/Calendar/googleCalendar'
import type { ReadingCache } from '@/widgetSystem/source'

import { MAIN, parseEventsKey } from './chosen'
import { calendarCode } from './code'
import {
  type CalendarReading,
  type Connecting,
  createGoogleStorage,
  type KeptConnections,
  type ListedConnection,
  parseConnections,
} from './storage'

/** A Connection as the page has it. */
export type Connection = {
  /** The address of the Google account. */
  account: string
  id: string
  /** Only the person can make it work again. */
  needsReconnect: boolean
  /** Epoch ms at which it was found to work again, or 0. */
  restored: number
}

export type GoogleState = {
  /** The oldest first, or null while they are not known. */
  connections: readonly Connection[] | null
  /** Whose they are; null for someone signed out, or whose device waits for a place. */
  email: string | null
  /** Whether what this browser has is known. */
  isKnown: boolean
  /** Whether Lander Plus is on offer to this account. */
  isOnOffer: boolean
  /** What the plan allows: `paused` in the days after a Lapse. Null while the plan is not known. */
  plan: Capabilities['calendar']['state'] | null
}

export const unknownGoogle: GoogleState = {
  connections: null,
  email: null,
  isKnown: false,
  isOnOffer: false,
  plan: null,
}

export type GoogleError = 'network' | 'not-paid' | 'signed-out' | 'too-many-tries' | 'unavailable'
export type GoogleResult = { error: GoogleError; ok: false } | { ok: true }

/** What a Widget, its options and the settings use. Stories and tests have one of their own. */
export type Google = Pick<
  GoogleClient,
  | 'checkPlan'
  | 'connect'
  | 'disconnect'
  | 'events'
  | 'listCalendars'
  | 'readEvents'
  | 'refresh'
  | 'state'
  | 'subscribe'
  | 'whenKnown'
>

const TokenSchema = v.object({
  accessToken: v.pipe(v.string(), v.minLength(1)),
  expiresAt: v.pipe(v.string(), v.isoTimestamp()),
})

/** A little longer than the link to Google's page works. */
const CONNECTING_MS = 15 * 60_000
/** A token is not used in its last minute. */
const TOKEN_LEFT_MS = 60_000
/** How old the list may be, and how old while a Connection has to be made to work again. */
const LIST_AGE_MS = 6 * 60 * 60_000
const TROUBLED_LIST_AGE_MS = 5 * 60_000
/** How long after a try to read the list the page tries again by itself. */
const LIST_RETRY_MS = 30_000
/** How often a list is read again when it was changed here meanwhile. */
const READS = 3
/** How long a refusal of Google's is believed over a server that knows nothing of it. */
const REFUSED_MS = 6 * 60 * 60_000
/** How old the events of an account that cannot be reached may be, beside those of the others. */
const BEHIND_MS = 24 * 60 * 60_000

type GoogleClientOptions = {
  account: AccountClient
  openTab?: (url: string) => Promise<unknown>
  serverUrl?: string
  storage?: ItemStorage
}

/**
 * Internal controller of the account's Google calendars: which Google accounts are connected, and
 * their events, which it reads straight from Google. Access tokens are in memory only.
 */
export class GoogleClient {
  /** The events of the last reads, by `eventsKey`. */
  readonly events: Required<ReadingCache<CalendarReading>> & {
    /** Forgets all but these. */
    prune: (keep: readonly string[]) => Promise<void>
  }

  get state(): GoogleState {
    return this.#state
  }

  #account
  /** The tokens on their way, by Connection. */
  #asking = new Map<string, { answer: Promise<string | null>; fresh: boolean }>()
  #billing
  /** By Connection, the ids behind the codes of its calendars. In memory only. */
  #codes = new Map<string, Map<string, string>>()
  #connecting: Promise<GoogleResult> | undefined
  #known: Promise<void> | undefined
  #listeners = new Set<() => void>()
  #looking: Promise<void> = Promise.resolve()
  #openTab
  #refreshing: Promise<boolean> | undefined
  #serverUrl
  #session: Session | null = null
  #state = unknownGoogle
  #store
  #tokens = new Map<string, { expiresAt: number; token: string }>()
  #triedAt = 0
  #turn = 0
  #watching = new Set<symbol>()

  constructor({
    account,
    openTab = (url) => browser.tabs.create({ url }),
    serverUrl = config.serverUrl,
    storage,
  }: GoogleClientOptions) {
    this.#account = account
    this.#billing = createBillingStorage(storage)
    this.#openTab = openTab
    this.#serverUrl = serverUrl
    this.#store = createGoogleStorage(storage)
    this.events = this.#createEvents()
  }

  /** Asks the server what the account has paid for. Says whether that has Google Calendar in it. */
  checkPlan = async (): Promise<boolean> => {
    const session = await this.#account.session()
    if (!session) return false
    try {
      const response = await this.#account.send(session.token, '/v1/me')
      const value: unknown = await response.json().catch(() => null)
      if (response.ok && isRecord(value) && value.pending === true) await this.#account.refresh()
      else if (response.ok) await this.#billing.receive(this.#account, session, value)
    } catch {
      // The plan stays as it was last known.
    }
    await this.#look()
    return this.#state.plan === 'on'
  }

  /**
   * Opens the page where a Google account is chosen, for the Widget it was begun from. The list is read
   * once this tab is looked at again. A Connection that has to be made to work again goes this way too.
   */
  connect = (widget: string): Promise<GoogleResult> => {
    this.#connecting ??= this.#connect(widget).finally(() => {
      this.#connecting = undefined
    })
    return this.#connecting
  }

  /** Ends a Connection, on every device. */
  disconnect = async (id: string): Promise<GoogleResult> => {
    const session = await this.#account.session()
    if (!session) return { error: 'signed-out', ok: false }
    try {
      const path = `/v1/google/${encodeURIComponent(id)}`
      const response = await this.#account.send(session.token, path, { method: 'DELETE' })
      // Another device may have been first.
      if (!response.ok && response.status !== 404) return refusal(response.status)
    } catch {
      return { error: 'network', ok: false }
    }
    const isChanged = await this.#store.change(
      this.#account,
      session,
      (kept) =>
        kept && {
          ...kept,
          connections: kept.connections.filter((connection) => connection.id !== id),
          rev: kept.rev + 1,
        },
    )
    if (isChanged) await this.#dropEventsOfOthers(session)
    await this.#look()
    return { ok: true }
  }

  /** The Google calendars a Connection can see, each with its code in place of its id. */
  listCalendars = async (id: string): Promise<CalendarsAnswer> => {
    const calendar = await this.#calendar()
    if (!calendar) return { calendars: [], failure: 'failed' }
    const answer = await calendar.listCalendars({ id })
    if (answer.failure === 'reconnect') await this.#refuse([id])
    const calendars = await this.#encode(id, answer)
    return calendars ? { ...answer, calendars } : { calendars: [], failure: 'failed' }
  }

  /**
   * The events for an `eventsKey`, or null when there are none to be had now. An account that cannot be
   * reached for now keeps its last ones beside those of the others.
   */
  readEvents = async (key: string): Promise<CalendarReading | null> => {
    const query = parseEventsKey(key)
    const calendar = await this.#calendar()
    if (!query || !calendar || this.#session?.email !== query.email) return null
    const session = this.#session
    const found = await Promise.all(query.read.map((one) => this.#decode(one)))
    const answer = await calendar.listEvents(
      found.flatMap(({ calendarIds, id }) => (calendarIds.length > 0 ? [{ calendarIds, id }] : [])),
      Date.now(),
    )
    const failures = [
      ...answer.failures.map((one) => ({
        ...one,
        calendarIds: one.calendarIds.map((id) => this.#codeOf(one.connectionId, id)),
      })),
      ...found.flatMap(({ failure }) => failure ?? []),
    ]
    const gone = [...answer.gone, ...found.flatMap((one) => one.gone)]
    const events = answer.events.map((event) => ({
      ...event,
      calendarId: this.#codeOf(event.connectionId, event.calendarId),
    }))
    if (!sameSession(await this.#account.session(), session)) return null
    await this.#refuse(
      failures
        .filter(({ reason }) => reason === 'reconnect')
        .map(({ connectionId }) => connectionId),
    )
    const asked = query.read.flatMap(({ calendarIds }) => calendarIds).length
    const failed = failures.flatMap(({ calendarIds }) => calendarIds).length
    if (failed > 0 && failed + gone.length >= asked) return null

    const before = await this.events.get(key)
    const behind: CalendarReading['behind'] = {}
    const all = [...events]
    for (const { calendarIds, connectionId, reason } of failures) {
      const since = before?.data.behind[connectionId] ?? before?.fetchedAt
      if (reason === 'reconnect' || !since || Date.now() - since > BEHIND_MS) continue
      behind[connectionId] = since
      for (const event of before?.data.events ?? []) {
        const isIts = event.connectionId === connectionId && calendarIds.includes(event.calendarId)
        // A calendar that did answer may have the same invitation, under another id.
        const isThere = events.some(
          ({ id, start, uid }) =>
            start === event.start && (id === event.id || (!!uid && uid === event.uid)),
        )
        if (isIts && !isThere) all.push(event)
      }
    }
    return { behind, events: all }
  }

  /** Reads the list of Connections. What cannot be had or read changes nothing. */
  refresh = (): Promise<boolean> => {
    if (!this.#refreshing) {
      const mine = this.#refresh().finally(() => {
        if (this.#refreshing === mine) this.#refreshing = undefined
      })
      this.#refreshing = mine
    }
    return this.#refreshing
  }

  start = () => {
    document.addEventListener('visibilitychange', this.#visit)
    window.addEventListener('focus', this.#visit)
    const stops = [
      this.#account.watchSession(() => void this.#look()),
      this.#billing.watch(() => void this.#look()),
      this.#store.watch(() => void this.#look()),
      manifestCache.watch(() => void this.#look()),
    ]
    this.#visit()
    return () => {
      stops.forEach((stop) => stop())
      document.removeEventListener('visibilitychange', this.#visit)
      window.removeEventListener('focus', this.#visit)
      this.#turn += 1
      this.#looking = Promise.resolve()
      this.#known = undefined
      this.#session = null
      this.#state = unknownGoogle
      this.#forget()
    }
  }

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  /**
   * The Connections that are new since `connect`, and the Widget it was begun from. Whichever tab asks
   * first has it, and no other after it.
   */
  takeConnected = async (): Promise<(Connecting & { added: string[] }) | null> => {
    const { connections, email } = this.#state
    if (!email || !connections) return null
    const added = (known: string[]) =>
      connections.map(({ id }) => id).filter((id) => !known.includes(id))
    const begun = await this.#store.connecting.take(email, ({ known }) => added(known).length > 0)
    return begun && { ...begun, added: added(begun.known) }
  }

  /** Keeps the list up to date for as long as a Calendar is on the page. */
  watch = () => {
    const id = Symbol()
    this.#watching.add(id)
    this.#visit()
    return () => {
      this.#watching.delete(id)
    }
  }

  /** Resolves once `state` is known. */
  whenKnown = (): Promise<void> => (this.#known ??= this.#look())

  /** Asks Google, for as long as the same account is signed in and has a plan for it. */
  async #calendar() {
    await this.whenKnown()
    const session = this.#session
    if (!session || this.#state.plan !== 'on') return null
    return createGoogleCalendar(
      this.#getToken,
      () => sameSession(this.#session, session) && this.#state.plan === 'on',
    )
  }

  #codeOf(connectionId: string, calendarId: string): string {
    if (calendarId === MAIN) return MAIN
    const codes = [...(this.#codes.get(connectionId) ?? [])]
    // Always there, as the id came from it. Never the id itself, which would then be kept.
    return codes.find(([, id]) => id === calendarId)?.[0] ?? ''
  }

  async #connect(widget: string): Promise<GoogleResult> {
    const session = await this.#account.session()
    if (!session) return { error: 'signed-out', ok: false }
    let known = this.#state.connections
    if (!known && (await this.refresh())) known = this.#state.connections
    if (!known) return { error: 'network', ok: false }
    let response: Response
    try {
      response = await this.#account.send(session.token, '/v1/google/connect', {
        body: '{}',
        method: 'POST',
      })
    } catch {
      return { error: 'network', ok: false }
    }
    const value: unknown = await response.json().catch(() => null)
    if (!sameSession(await this.#account.session(), session))
      return { error: 'signed-out', ok: false }
    if (!response.ok) {
      const refused = refusal(response.status)
      if (refused.error === 'not-paid') await this.checkPlan()
      return refused
    }
    const url = isRecord(value) ? value.url : null
    if (!this.#isOwnAddress(url)) return { error: 'unavailable', ok: false }
    // Before the tab opens, as this one may be closed or looked at again at any moment after.
    await this.#store.connecting.begin({
      email: session.email,
      known: known.map(({ id }) => id),
      until: Date.now() + CONNECTING_MS,
      widget,
    })
    try {
      if (!sameSession(await this.#account.session(), session)) throw new Error('Signed out')
      await this.#openTab(url)
    } catch {
      await this.#store.connecting.end()
      return { error: 'unavailable', ok: false }
    }
    return { ok: true }
  }

  #createEvents(): GoogleClient['events'] {
    const { change, read, watch } = this.#store.events
    const isEmail = async (email: string) => (await this.#account.session())?.email === email
    return {
      get: async (key) => {
        const email = parseEventsKey(key)?.email
        return email && (await isEmail(email)) ? read(email, key) : null
      },
      prune: async (keep) => {
        const email = (await this.#account.session())?.email
        if (!email) return
        await change(
          email,
          () => isEmail(email),
          (readings) => only(readings, (key) => keep.includes(key)),
        )
      },
      set: async (key, reading) => {
        const query = parseEventsKey(key)
        if (!query) return
        const { email } = query
        // Signed out, or one of its Connections ended, while it was on its way.
        const isStill = async () => {
          const kept = (await isEmail(email)) ? await this.#store.read(email) : null
          return query.read.every(({ id }) => kept?.connections.some((one) => one.id === id))
        }
        await change(email, isStill, (readings) => ({ ...readings, [key]: reading }))
      },
      watch: (key, onChange) => {
        const email = parseEventsKey(key)?.email
        return email ? watch(email, key, onChange) : () => {}
      },
    }
  }

  /** The ids to read behind ticked calendars, from the list of them when one is not known yet. */
  async #decode({ calendarIds: codes, id }: ConnectionCalendars) {
    const isKnown = (code: string) => code === MAIN || this.#codes.get(id)?.has(code)
    const listed = codes.every(isKnown) ? null : await this.listCalendars(id)
    const unknown = codes.filter((code) => !isKnown(code))
    const isGone = !listed?.failure
    return {
      calendarIds: codes.flatMap((code) =>
        code === MAIN ? MAIN : (this.#codes.get(id)?.get(code) ?? []),
      ),
      failure:
        unknown.length > 0 && listed?.failure
          ? { calendarIds: unknown, connectionId: id, reason: listed.failure }
          : null,
      gone: isGone ? unknown.map((calendarId) => ({ calendarId, connectionId: id })) : [],
      id,
    }
  }

  /** Forgets the events of Connections the account no longer has. */
  async #dropEventsOfOthers(session: Session) {
    const kept = await this.#store.read(session.email)
    const ids = new Set(kept?.connections.map(({ id }) => id))
    await this.#store.events.change(
      session.email,
      async () => sameSession(await this.#account.session(), session),
      (readings) =>
        only(readings, (key) => !!parseEventsKey(key)?.read.every(({ id }) => ids.has(id))),
    )
  }

  /** Remembers the codes. Null when there is no secret to make them with. */
  async #encode(id: string, { calendars, failure }: CalendarsAnswer) {
    const session = this.#session
    const kept = session && (await this.#store.read(session.email))
    const calendarKey = kept?.connections.find((one) => one.id === id)?.calendarKey
    if (!session || !calendarKey) return null
    const coded = await Promise.all(
      calendars.map(async (one) => ({ ...one, code: await calendarCode(calendarKey, one.id) })),
    )
    if (!sameSession(this.#session, session)) return null
    // A list that is not whole takes none away: a read under way still goes by them.
    const before = failure ? [...(this.#codes.get(id) ?? [])] : []
    this.#codes.set(id, new Map([...before, ...coded.map((one) => [one.code, one.id] as const)]))
    return coded.map(({ code, name, primary }) => ({ id: primary ? MAIN : code, name, primary }))
  }

  #forget() {
    this.#asking.clear()
    this.#codes.clear()
    this.#refreshing = undefined
    this.#tokens.clear()
    this.#triedAt = 0
  }

  #getToken: GetToken = (id, { fresh }) => {
    const before = this.#asking.get(id)
    if (before && (before.fresh || !fresh)) return before.answer
    const answer = (before?.answer ?? Promise.resolve())
      .catch(() => null)
      .then(() => this.#requestToken(id, fresh))
    const mine = { answer, fresh }
    this.#asking.set(id, mine)
    const end = () => {
      if (this.#asking.get(id) === mine) this.#asking.delete(id)
    }
    answer.then(end, end)
    return answer
  }

  #isOwnAddress(address: unknown): address is string {
    if (typeof address !== 'string') return false
    try {
      const url = new URL(address)
      return url.origin === new URL(this.#serverUrl).origin && !url.username && !url.password
    } catch {
      return false
    }
  }

  /** Brings the state up to date. When another look begins meanwhile, it is over when that one is. */
  #look(): Promise<void> {
    this.#looking = this.#lookNow((this.#turn += 1))
    return this.#looking
  }

  async #lookNow(turn: number): Promise<void> {
    const session = await this.#account.session()
    const kept = session ? await this.#store.read(session.email) : null
    const billing = session ? await this.#billing.read(session.email) : null
    const isOpen = await getPaidSwitch()
    if (turn !== this.#turn) return this.#looking
    if (session ? !sameSession(this.#session, session) : this.#session) this.#forget()
    this.#session = session
    const allows = billing && capabilities(billing.entitlement, new Date())
    const plan = allows?.calendar.state ?? null
    // Its Connections are gone from the server too, so nothing of them stays here.
    if (plan === 'off' && kept) await this.#store.clear()
    if (turn !== this.#turn) return this.#looking
    const connections = plan === 'off' ? [] : kept && kept.connections.map(toConnection(kept))
    for (const id of this.#tokens.keys())
      if (!connections?.some((connection) => connection.id === id)) this.#tokens.delete(id)
    const state: GoogleState = {
      connections,
      email: session?.email ?? null,
      isKnown: true,
      isOnOffer: !!allows && !allows.paid && (isOpen || billing.preview),
      plan,
    }
    if (JSON.stringify(state) !== JSON.stringify(this.#state)) {
      this.#state = state
      this.#listeners.forEach((listener) => listener())
    }
    const isTroubled = !!connections?.some(({ needsReconnect }) => needsReconnect)
    const oldest = isTroubled ? TROUBLED_LIST_AGE_MS : LIST_AGE_MS
    const isOld = !kept || Date.now() - kept.readAt >= oldest
    if (isOld && this.#mayRead() && Date.now() - this.#triedAt >= LIST_RETRY_MS) void this.refresh()
  }

  /** Whether the page has use for the list now. */
  #mayRead() {
    return (
      this.#watching.size > 0 &&
      this.#session !== null &&
      this.#state.plan === 'on' &&
      document.visibilityState !== 'hidden'
    )
  }

  async #refresh(): Promise<boolean> {
    this.#triedAt = Date.now()
    const session = await this.#account.session()
    if (!session) return false
    for (let read = 0; read < READS; read += 1) {
      const rev = (await this.#store.read(session.email))?.rev ?? 0
      let listed: ListedConnection[] | null
      try {
        const response = await this.#account.send(session.token, '/v1/google')
        // A server that does not know of them has none.
        if (response.status === 404) listed = []
        else listed = response.ok ? parseConnections(await response.json().catch(() => null)) : null
      } catch {
        return false
      }
      if (!listed) return false
      const connections = listed
      const isWritten = await this.#store.change(this.#account, session, (kept) =>
        (kept?.rev ?? 0) === rev ? withList(kept, session.email, connections) : null,
      )
      if (isWritten) {
        await this.#dropEventsOfOthers(session)
        await this.#look()
        return true
      }
      if (!sameSession(await this.#account.session(), session)) return false
    }
    return false
  }

  /** Google itself takes these no more, whatever the server says of them. */
  async #refuse(ids: readonly string[]) {
    const session = await this.#account.session()
    if (!session || ids.length === 0) return
    await this.#store.change(this.#account, session, (kept) => {
      const working = kept?.connections.filter(
        (one) => ids.includes(one.id) && !toConnection(kept)(one).needsReconnect,
      )
      if (!kept || !working?.length) return null
      const refused = Object.fromEntries(working.map(({ id }) => [id, Date.now()]))
      return { ...kept, refused: { ...kept.refused, ...refused } }
    })
    await this.#look()
  }

  /** Nothing it throws has a token in it. */
  async #requestToken(id: string, fresh: boolean): Promise<string | null> {
    const session = this.#session
    const isStill = async () =>
      session !== null &&
      sameSession(this.#session, session) &&
      sameSession(await this.#account.session(), session)
    if (!session || !(await isStill()) || this.#state.plan !== 'on')
      throw new Error('No token for this account now')
    const connection = this.#state.connections?.find((one) => one.id === id)
    if (!connection || connection.needsReconnect) return null
    const kept = this.#tokens.get(id)
    if (kept && !fresh && kept.expiresAt - Date.now() > TOKEN_LEFT_MS) return kept.token
    this.#tokens.delete(id)
    const response = await this.#account.send(
      session.token,
      `/v1/google/${encodeURIComponent(id)}/token`,
      { body: JSON.stringify(fresh ? { fresh } : {}), method: 'POST' },
    )
    const value: unknown = await response.json().catch(() => null)
    if (!(await isStill())) throw new Error('Signed out')
    if (response.ok) {
      const answer = v.safeParse(TokenSchema, value)
      if (!answer.success) throw new Error('The token cannot be read')
      if (!this.#state.connections?.some((one) => one.id === id)) throw new Error('Disconnected')
      const { accessToken: token, expiresAt } = answer.output
      this.#tokens.set(id, { expiresAt: Date.parse(expiresAt), token })
      return token
    }
    if (isRecord(value) && value.error === 'needs_reconnect') {
      await this.#refuse([id])
      return null
    }
    if (response.status === 404) void this.refresh()
    if (refusal(response.status).error === 'not-paid') void this.checkPlan()
    throw new Error('No token now')
  }

  /** The page is looked at again, or opens: a Google account may have been connected meanwhile. */
  #visit = () => {
    if (document.visibilityState === 'hidden') return
    const looked = this.#look()
    this.#known ??= looked
    void looked.then(async () => {
      const { email } = this.#state
      if (!email || !this.#mayRead()) return
      if (await this.#store.connecting.read(email)) await this.refresh()
    })
  }
}

/** A Connection as the page has it, with what Google itself said of it. */
const toConnection =
  ({ refused, restored }: Pick<KeptConnections, 'refused' | 'restored'>) =>
  ({ account, id, needsReconnect }: ListedConnection): Connection => ({
    account,
    id,
    needsReconnect: needsReconnect || Date.now() - (refused[id] ?? 0) < REFUSED_MS,
    restored: restored[id] ?? 0,
  })

/** What is kept once the server has said what the list is. */
function withList(
  kept: KeptConnections | null,
  email: string,
  connections: ListedConnection[],
): KeptConnections {
  const before = kept ?? { connections: [], refused: {}, restored: {}, rev: 0 }
  // Google's word counts until the person has agreed again, for that Google account alone.
  const hasAgreedAgain = (id: string) => {
    const [was, is] = [before.connections, connections].map((list) =>
      list.find((one) => one.id === id),
    )
    return !!was && !!is && was.connected !== is.connected
  }
  const refused = only(before.refused, (id) => !hasAgreedAgain(id)) ?? before.refused
  const restored = { ...before.restored }
  for (const connection of connections) {
    const was = before.connections.find(({ id }) => id === connection.id)
    const isBack =
      was &&
      toConnection(before)(was).needsReconnect &&
      !toConnection({ refused, restored })(connection).needsReconnect
    if (isBack) restored[connection.id] = Date.now()
  }
  const isListed = (id: string) => connections.some((connection) => connection.id === id)
  return {
    connections,
    email,
    readAt: Date.now(),
    refused: only(refused, isListed) ?? refused,
    restored: only(restored, isListed) ?? restored,
    rev: before.rev,
  }
}

/** The entries whose key is wanted, or null when that is all of them. */
function only<T>(entries: Record<string, T>, isWanted: (key: string) => boolean) {
  const wanted = Object.entries(entries).filter(([key]) => isWanted(key))
  return wanted.length === Object.keys(entries).length ? null : Object.fromEntries(wanted)
}

function refusal(status: number): { error: GoogleError; ok: false } {
  const errors: Record<number, GoogleError> = {
    401: 'signed-out',
    402: 'not-paid',
    409: 'not-paid',
    429: 'too-many-tries',
  }
  return { error: errors[status] ?? 'unavailable', ok: false }
}
