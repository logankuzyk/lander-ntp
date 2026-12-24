import { fakeBrowser } from 'wxt/testing/fake-browser'

import { AccountClient } from '@/account/account'
import { type Entitlement, NO_ENTITLEMENT } from '@/billing/shared/entitlement'
import { fakeAccountServer, type ServerRequest } from '@/test/accountServer'
import {
  FIXTURE_NOW,
  makeCalendarsPage,
  makeEventsPage,
  makeGoogleError,
  makeGoogleEvent,
} from '@/widgets/Calendar/fixtures'

import { type ChosenCalendar, eventsKey } from './chosen'
import { GoogleClient } from './client'

const EMAIL = 'person@example.com'
const OTHER = 'other@example.com'
const DAY = 24 * 60 * 60_000
const PAID: Entitlement = { ...NO_ENTITLEMENT, plan: 'monthly', state: 'active' }
const ended = (daysAgo: number): Entitlement => ({
  ...PAID,
  endedAt: new Date(FIXTURE_NOW - daysAgo * DAY).toISOString(),
  state: 'ended',
})

let server: ReturnType<typeof fakeAccountServer>
let account: AccountClient
let google: GoogleClient
let openTab: ReturnType<typeof vi.fn<(url: string) => Promise<unknown>>>
let stops: (() => void)[]
/** What was asked of Google itself: which calendar's events, or the list, and with which token. */
let asked: { token: string; what: string }[]
let answerGoogle: (what: string, token: string) => Promise<Response> | Response

const flush = () => vi.advanceTimersByTimeAsync(1)
const store = fakeBrowser.storage.local
const signIn = (email = EMAIL) => store.set({ account: { email, token: `session-${email}` } })
const plan = (entitlement: Entitlement, email = EMAIL) => {
  server.setBilling({ entitlement, preview: false })
  return store.set({ entitlement: { email, entitlement, preview: false } })
}
const kept = async (name: string) => (await store.get(name))[name]
const of = (part: string) =>
  server.requests.filter(({ path }) => path.startsWith('/v1/google') && path.includes(part))
const lists = () => server.requests.filter(({ path }) => path === '/v1/google')
const key = (chosen: ChosenCalendar[] | null = null, client = google) =>
  eventsKey(client.state.email!, chosen, client.state.connections!)
/** Reads events as the shared loader does: into the cache too. */
const load = async (chosen: ChosenCalendar[] | null = null, client = google) => {
  const under = key(chosen, client)
  const data = await client.readEvents(under)
  if (data) await client.events.set(under, { data, fetchedAt: Date.now() })
  return data
}
const main = (...connections: string[]) =>
  connections.map((connection) => ({ calendar: 'primary', connection }))
/** Answers that a test gives when it wants to. */
const hold = (which: (request: ServerRequest) => boolean) => {
  const answers: ((response?: Response) => void)[] = []
  server.answer = (request) =>
    which(request) ? new Promise((resolve) => answers.push(resolve)) : undefined
  return answers
}
const openTabWith = (client = new AccountClient({ fetch: server.fetch })) => {
  const tab = new GoogleClient({ account: client, openTab })
  stops.push(tab.start())
  return tab
}
const look = (visibility: DocumentVisibilityState = 'visible') => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visibility)
  document.dispatchEvent(new Event('visibilitychange'))
  return flush()
}

beforeEach(async () => {
  vi.useFakeTimers({ now: FIXTURE_NOW })
  vi.stubEnv('BROWSER', 'chrome')
  asked = []
  answerGoogle = (what) =>
    Response.json(what === 'list' ? makeCalendarsPage() : makeEventsPage([makeGoogleEvent()]))
  vi.stubGlobal(
    'fetch',
    vi.fn(async (address: string, init: RequestInit) => {
      const what = /calendars\/([^/]+)\/events/.exec(address)?.[1]
      const token = new Headers(init.headers).get('authorization')!.replace('Bearer ', '')
      expect(address).not.toContain('secret')
      const call = { token, what: what ? decodeURIComponent(what) : 'list' }
      asked.push(call)
      return answerGoogle(call.what, token)
    }),
  )
  server = fakeAccountServer()
  account = new AccountClient({ fetch: server.fetch })
  openTab = vi.fn(async () => {})
  google = new GoogleClient({ account, openTab })
  await signIn()
  await plan(PAID)
  stops = [google.start()]
  await flush()
})
afterEach(async () => {
  // Whatever the test did, nothing that is stored holds a token of Google's.
  expect(JSON.stringify(await store.get(null))).not.toContain('secret')
  expect(await fakeBrowser.storage.sync.get(null)).toEqual({})
  stops.forEach((stop) => stop())
  await flush()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the list of Connections', () => {
  it('asks for nothing until a Calendar is on the page, then keeps it with whose it is', async () => {
    const connection = server.addConnection('home@example.com')
    expect(server.requests).toEqual([])
    google.watch()
    await flush()
    expect(google.state.connections).toMatchObject([
      { account: 'home@example.com', id: connection.id, needsReconnect: false },
    ])
    expect(await kept('googleConnections')).toMatchObject({ email: EMAIL })
    // Another tab has it without asking.
    const tab = openTabWith()
    tab.watch()
    await flush()
    expect(tab.state).toEqual(google.state)
    expect(lists()).toHaveLength(1)
  })

  it.each<[string, () => Promise<unknown> | void]>([
    ['signed out', () => store.set({ account: null })],
    ['free', () => plan(NO_ENTITLEMENT)],
    ['lapsed', () => plan(ended(3))],
    ['a plan that is not known', () => store.remove('entitlement')],
    ['a tab nobody looks at', () => look('hidden')],
    [
      'Firefox without consent',
      () => {
        vi.stubEnv('BROWSER', 'firefox')
        vi.spyOn(fakeBrowser.permissions, 'contains').mockResolvedValue(false as never)
      },
    ],
  ])('makes no request while there is %s', async (_name, change) => {
    await change()
    // As the page sees it when it opens.
    stops.splice(0).forEach((stop) => stop())
    const tab = openTabWith()
    tab.watch()
    await flush()
    await vi.advanceTimersByTimeAsync(DAY)
    expect(server.requests).toEqual([])
    expect(asked).toEqual([])
  })

  it('leaves a list that is too old until the tab is looked at', async () => {
    google.watch()
    await flush()
    await look('hidden')
    vi.setSystemTime(FIXTURE_NOW + DAY)
    await plan({ ...PAID, plan: 'yearly' })
    await flush()
    expect(lists()).toHaveLength(1)
    await look()
    expect(lists()).toHaveLength(2)
  })

  it('makes no request of Google for someone who does not pay', async () => {
    server.addConnection('home@example.com')
    await google.refresh()
    const under = key()
    const { id } = google.state.connections![0]!
    await plan(ended(3))
    await flush()
    server.requests.length = 0
    expect(await google.readEvents(under)).toBeNull()
    expect(await google.listCalendars(id)).toEqual({ calendars: [], failure: 'failed' })
    expect(server.requests).toEqual([])
    expect(asked).toEqual([])
  })

  it.each([
    ['no JSON', () => new Response('<html>')],
    ['no list', () => Response.json({ connections: 'none' })],
    ['a Connection it cannot read', () => Response.json({ connections: [{ id: 1 }] })],
    ['an error', () => Response.json({ error: 'internal_error' }, { status: 500 })],
    [
      'no connection',
      () => {
        throw new TypeError('offline')
      },
    ],
  ])('keeps those that are there at %s', async (_name, answer) => {
    server.addConnection('home@example.com')
    await google.refresh()
    const before = google.state
    server.answer = answer
    expect(await google.refresh()).toBe(false)
    expect(google.state).toBe(before)
  })

  it('has none on a server that does not know of them, which says that it is not available', async () => {
    server.hasGoogle = false
    expect(await google.refresh()).toBe(true)
    expect(google.state.connections).toEqual([])
    expect(await google.connect('w')).toEqual({ error: 'unavailable', ok: false })
  })

  it('stores nothing of an answer that it does not know', async () => {
    server.answer = () =>
      Response.json({
        connections: [
          { accessToken: 'secret', account: 'a@b.c', created: '', id: 'x', needsReconnect: false },
        ],
      })
    await google.refresh()
    expect(google.state.connections).toHaveLength(1)
    expect(JSON.stringify(await kept('googleConnections'))).not.toContain('secret')
  })

  it('reads again a list that was changed here while it was on its way', async () => {
    const { id } = server.addConnection('home@example.com')
    server.addConnection('work@example.com')
    await google.refresh()
    const stale = Response.json({ connections: [...server.connections] })
    const answers = hold(({ method, path }) => method === 'GET' && path === '/v1/google')
    const reading = google.refresh()
    await flush()
    await google.disconnect(id)
    server.answer = undefined
    answers[0]!(stale)
    expect(await reading).toBe(true)
    expect(google.state.connections?.map((one) => one.account)).toEqual(['work@example.com'])
  })
})

describe('who has what', () => {
  it.each<[string, Entitlement, string, number]>([
    ['pays', PAID, 'on', 1],
    ['has a failed payment', { ...PAID, state: 'past_due' }, 'on', 1],
    ['lapsed three days ago', ended(3), 'paused', 1],
    ['lapsed a month ago', ended(31), 'off', 0],
    ['is free', NO_ENTITLEMENT, 'off', 0],
  ])('for an account that %s', async (_name, entitlement, expected, count) => {
    server.addConnection('home@example.com')
    await google.refresh()
    await plan(entitlement)
    await flush()
    expect(google.state.plan).toBe(expected)
    expect(google.state.connections).toHaveLength(count)
  })

  it('keeps nothing of the calendars here once a Lapse is a month old', async () => {
    server.addConnection('home@example.com')
    await google.refresh()
    await load()
    await plan(ended(3))
    await flush()
    expect(await kept('googleConnections')).toBeTruthy()
    await plan(ended(31))
    await flush()
    for (const name of ['googleConnections', 'calendarEvents', 'googleConnecting'])
      expect(await kept(name)).toBeFalsy()
  })

  it('comes back by itself when the account pays again', async () => {
    server.addConnection('home@example.com')
    google.watch()
    await flush()
    await plan(ended(3))
    await flush()
    expect(google.state.plan).toBe('paused')
    await plan(PAID)
    await flush()
    expect(google.state).toMatchObject({ connections: [{ needsReconnect: false }], plan: 'on' })
    expect((await load())?.events).toHaveLength(1)
  })

  it('learns of a Lapse from the server, and asks Google no more', async () => {
    server.addConnection('home@example.com')
    await google.refresh()
    server.setBilling({ entitlement: ended(1), preview: false })
    expect(await load()).toBeNull()
    await flush()
    expect(google.state.plan).toBe('paused')
    expect(asked).toEqual([])
  })
})

describe('signing out', () => {
  beforeEach(async () => {
    server.addConnection('home@example.com')
    await google.refresh()
    await load()
    await google.connect('w')
    for (const name of ['googleConnections', 'calendarEvents', 'googleConnecting'])
      expect(await kept(name)).toBeTruthy()
  })
  const expectNothing = async () => {
    for (const name of ['googleConnections', 'calendarEvents', 'googleConnecting'])
      expect(await kept(name)).toBeFalsy()
  }

  it('takes everything from this browser', async () => {
    await account.signOut()
    await flush()
    await expectNothing()
    expect(google.state).toMatchObject({ connections: null, email: null })
  })

  it('does so when this device was signed out elsewhere', async () => {
    server.answer = () => Response.json({}, { status: 401 })
    await google.refresh()
    await flush()
    await expectNothing()
  })

  it.each<[string, (request: ServerRequest) => boolean, () => Promise<unknown>]>([
    ['the list', ({ path }) => path === '/v1/google', () => google.refresh()],
    ['a token', ({ path }) => path.endsWith('/token'), () => load()],
  ])('drops %s that was on its way', async (_name, which, ask) => {
    // Past the life of the token there was.
    vi.setSystemTime(FIXTURE_NOW + 2 * 60 * 60_000)
    const answers = hold(which)
    const asking = ask()
    await flush()
    expect(answers).toHaveLength(1)
    asked.length = 0
    await account.signOut()
    answers[0]!()
    await asking
    await flush()
    await expectNothing()
    expect(asked).toEqual([])
  })

  it('drops events that were on their way, and asks for no more of them', async () => {
    const waiting: ((response: Response) => void)[] = []
    const ids = Array.from({ length: 12 }, (_, at) => `c${at}@example.com`)
    answerGoogle = (what) =>
      what === 'list'
        ? Response.json(makeCalendarsPage(ids.map((id) => ({ id, summary: id }))))
        : new Promise((resolve) => waiting.push(resolve))
    const { id } = google.state.connections![0]!
    const many = (await google.listCalendars(id)).calendars.map((one) => ({
      calendar: one.id,
      connection: id,
    }))
    asked.length = 0
    const reading = load(many)
    await flush()
    expect(asked).toHaveLength(4)
    await account.signOut()
    await flush()
    waiting.forEach((answer) => answer(Response.json(makeEventsPage())))
    expect(await reading).toBeNull()
    expect(asked).toHaveLength(4)
    await expectNothing()
  })

  it('never writes the events of someone who has signed out meanwhile', async () => {
    const under = key()
    await account.signOut()
    await google.events.set(under, { data: { behind: {}, events: [] }, fetchedAt: Date.now() })
    await expectNothing()
  })

  it('shows another account nothing of it', async () => {
    const under = key()
    await signIn(OTHER)
    await plan(PAID, OTHER)
    await flush()
    expect(google.state).toMatchObject({ connections: null, email: OTHER })
    expect(await google.events.get(under)).toBeNull()
    expect(await google.readEvents(under)).toBeNull()
  })
})

describe('tokens', () => {
  const tokens = () => of('/token')
  beforeEach(async () => {
    server.addConnection('home@example.com')
    await google.refresh()
  })

  it('asks for one at a time, and uses it until its last minute', async () => {
    const { id } = google.state.connections![0]!
    const two = ['a', 'b'].map((calendar) => ({ calendar, connection: id }))
    await Promise.all([load(two), load(), google.listCalendars(id)])
    expect(tokens()).toHaveLength(1)
    expect(new Set(asked.map(({ token }) => token)).size).toBe(1)
    await vi.advanceTimersByTimeAsync(58 * 60_000)
    await load()
    expect(tokens()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(2 * 60_000)
    await load()
    expect(tokens()).toHaveLength(2)
  })

  it('asks for a fresh one once when Google refuses the last', async () => {
    const refused = new Set<string>()
    answerGoogle = (_what, token) => {
      if (refused.size === 0) refused.add(token)
      return refused.has(token)
        ? Response.json(makeGoogleError(401, 'authError'), { status: 401 })
        : Response.json(makeEventsPage([makeGoogleEvent()]))
    }
    expect((await load())?.events).toHaveLength(1)
    expect(tokens().map(({ body }) => body)).toEqual([{}, { fresh: true }])
  })

  it('asks for one fresh token when two Widgets are refused at once', async () => {
    const old = new Set<string>()
    answerGoogle = (_what, token) => {
      if (old.size === 0) old.add(token)
      return old.has(token)
        ? Response.json(makeGoogleError(401, 'authError'), { status: 401 })
        : Response.json(makeEventsPage([makeGoogleEvent()]))
    }
    const { id } = google.state.connections![0]!
    await Promise.all([load(), load([{ calendar: 'a', connection: id }])])
    expect(tokens().filter(({ body }) => (body as { fresh?: boolean }).fresh)).toHaveLength(1)
  })

  it('is asked of nobody for a Connection that has to be made to work again', async () => {
    server.connections[0]!.needsReconnect = true
    expect(await load()).toBeNull()
    expect(tokens()).toHaveLength(1)
    expect(google.state.connections).toMatchObject([{ needsReconnect: true }])
    await load()
    expect(tokens()).toHaveLength(1)
  })

  it.each([
    ['google_unavailable', 503],
    ['rate_limited', 429],
  ])('fails only for now at %s', async (error, status) => {
    server.answer = ({ path }) =>
      path.endsWith('/token') ? Response.json({ error }, { status }) : undefined
    expect(await load()).toBeNull()
    expect(google.state.connections).toMatchObject([{ needsReconnect: false }])
  })

  it('reads the list again for a Connection that another device ended', async () => {
    server.connections.splice(0)
    await load()
    await flush()
    expect(google.state.connections).toEqual([])
  })

  it('says nothing of a token in what it throws or logs', async () => {
    const logged = (['error', 'log', 'warn'] as const).map((level) => vi.spyOn(console, level))
    server.answer = ({ path }) =>
      path.endsWith('/token') ? Response.json({ accessToken: 'secret-odd' }) : undefined
    expect(await load()).toBeNull()
    logged.forEach((spy) => expect(spy).not.toHaveBeenCalled())
  })
})

describe('events', () => {
  let home: string
  let work: string
  beforeEach(async () => {
    home = server.addConnection('home@example.com').id
    work = server.addConnection('work@example.com').id
    await google.refresh()
    // An event each, told apart by whose token it is read with.
    answerGoogle = (_what, token) => {
      const id = token.includes(`-${home}-`) ? 'home' : 'work'
      return Response.json(makeEventsPage([makeGoogleEvent({ iCalUID: id, id, summary: id })]))
    }
  })
  const titles = (reading: Awaited<ReturnType<typeof load>>) =>
    reading?.events.map(({ title }) => title).sort()

  describe('of a colleague’s calendar, whose id is their address', () => {
    const colleague = 'colleague@example.com'
    let ticked: ChosenCalendar[]
    beforeEach(async () => {
      answerGoogle = (what) =>
        Response.json(
          what === 'list'
            ? makeCalendarsPage([
                { id: EMAIL, primary: true, summary: 'Mine' },
                { id: colleague, summary: 'Theirs' },
              ])
            : makeEventsPage([
                makeGoogleEvent({ iCalUID: `of ${what.length}`, id: what, summary: 'Lunch' }),
              ]),
        )
      const { calendars } = await google.listCalendars(home)
      ticked = calendars.map(({ id }) => ({ calendar: id, connection: home }))
      asked.length = 0
    })

    it('are read by its id, which nothing that is stored has', async () => {
      expect(ticked[0]).toEqual({ calendar: 'primary', connection: home })
      expect(ticked[1]!.calendar).toMatch(/^[\w-]{22}$/)
      const reading = await load(ticked)
      expect(asked.map(({ what }) => what).sort()).toEqual([colleague, 'primary'])
      expect(new Set(reading?.events.map(({ calendarId }) => calendarId))).toEqual(
        new Set(ticked.map(({ calendar }) => calendar)),
      )
      // The event's own id is the fake's: Google's is no address.
      const stored = JSON.stringify([key(ticked), ticked, await store.get(null)])
      expect(stored.replaceAll(`"id":"${colleague}"`, '')).not.toContain(colleague)
    })

    it('are asked for by a new tab with one look at the list', async () => {
      const tab = openTabWith()
      await flush()
      expect((await tab.readEvents(key(ticked, tab)))?.events).toHaveLength(2)
      expect(asked.filter(({ what }) => what === 'list')).toHaveLength(1)
      await tab.readEvents(key(ticked, tab))
      expect(asked.filter(({ what }) => what === 'list')).toHaveLength(1)
    })

    it('are left out once it is gone from the list, and the others stay', async () => {
      const old = [ticked[0]!, { calendar: 'x'.repeat(22), connection: home }]
      expect((await load(old))?.events).toHaveLength(1)
      // Nothing of it was asked of Google.
      expect(asked.map(({ what }) => what).sort()).toEqual(['list', 'primary'])
      expect((await load([old[1]!]))?.events).toEqual([])
    })

    it('stay as they were when the list cannot be had', async () => {
      await load(ticked)
      const tab = openTabWith()
      await flush()
      const before = answerGoogle
      answerGoogle = (what, token) =>
        what === 'list' ? new Response('', { status: 500 }) : before(what, token)
      const reading = await tab.readEvents(key(ticked, tab))
      expect(reading?.events).toHaveLength(2)
      expect(Object.keys(reading!.behind)).toEqual([home])
    })

    it('keep their codes when the list fails while they are read', async () => {
      const before = answerGoogle
      let release = () => {}
      const held = new Promise<void>((resolve) => (release = resolve))
      answerGoogle = async (what, token) => {
        if (what === 'list') return new Response('', { status: 500 })
        await held
        return before(what, token)
      }
      const reading = google.readEvents(key(ticked))
      await flush()
      expect((await google.listCalendars(home)).failure).toBe('failed')
      release()
      const codes = (await reading)?.events.map(({ calendarId }) => calendarId)
      expect(codes?.sort()).toEqual(ticked.map(({ calendar }) => calendar).sort())
    })

    it('cannot be read when the server has lost the secret, and no address is let through', async () => {
      server.connections.find(({ id }) => id === home)!.calendarKey = null
      await google.refresh()
      expect(await google.listCalendars(home)).toEqual({ calendars: [], failure: 'failed' })
      const tab = openTabWith()
      await flush()
      expect(await tab.readEvents(key([ticked[1]!], tab))).toBeNull()
    })
  })

  it('keeps them for every tab, with whose they are', async () => {
    const heard = vi.fn()
    const tab = openTabWith()
    await flush()
    google.events.watch(key(), heard)
    await load()
    expect(titles((await tab.events.get(key()))!.data)).toEqual(['home'])
    expect(await kept('calendarEvents')).toMatchObject({ email: EMAIL })
    await flush()
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('has an invitation once that a calendar which fails had under another id', async () => {
    const both = main(home, work)
    const isHome = (token: string) => token.includes(`-${home}-`)
    const invitation = (id: string, accepted: boolean) =>
      makeGoogleEvent({
        attendees: [{ responseStatus: accepted ? 'accepted' : 'needsAction', self: true }],
        iCalUID: 'the-same',
        id,
        summary: 'Lunch',
      })
    answerGoogle = (_what, token) =>
      Response.json(
        makeEventsPage([isHome(token) ? invitation('mine', true) : invitation('theirs', false)]),
      )
    expect((await load(both))?.events.map(({ id }) => id)).toEqual(['mine'])
    const before = answerGoogle
    answerGoogle = (what, token) =>
      isHome(token) ? new Response('', { status: 500 }) : before(what, token)
    expect((await load(both))?.events).toHaveLength(1)
  })

  it('writes over what is left of another account, and keeps none of it', async () => {
    await store.set({ calendarEvents: { email: OTHER, readings: { theirs: { data: 1 } } } })
    await load()
    const stored = (await kept('calendarEvents')) as { email: string; readings: object }
    expect(stored.email).toBe(EMAIL)
    expect(Object.keys(stored.readings)).toEqual([key()])
  })

  it('draws nothing from the store that it cannot read, or that links elsewhere than https', async () => {
    await load()
    const under = key()
    const stored = (await kept('calendarEvents')) as {
      readings: Record<string, { data: { events: { link: string }[] } }>
    }
    stored.readings[under]!.data.events[0]!.link = 'javascript:alert(1)'
    await store.set({ calendarEvents: stored })
    expect(await google.events.get(under)).toBeNull()
  })

  it('keeps the events of one account when Google refuses the other', async () => {
    const all = main(home, work)
    expect(titles(await load(all))).toEqual(['home', 'work'])
    const answer = answerGoogle
    answerGoogle = (what, token) =>
      token.includes(`-${work}-`)
        ? Response.json(makeGoogleError(401, 'authError'), { status: 401 })
        : answer(what, token)
    expect(titles(await load(all))).toEqual(['home'])
    expect(google.state.connections).toMatchObject([
      { needsReconnect: false },
      { needsReconnect: true },
    ])
    // The server knows nothing of it, and is not believed over Google.
    await google.refresh()
    expect(google.state.connections).toMatchObject([{}, { needsReconnect: true }])
  })

  it('keeps the last events of an account that cannot be reached, for a day', async () => {
    const all = main(home, work)
    const readAt = Date.now()
    await load(all)
    const answer = answerGoogle
    answerGoogle = (what, token) =>
      token.includes(`-${work}-`) ? new Response('', { status: 500 }) : answer(what, token)
    vi.setSystemTime(FIXTURE_NOW + 10 * 60_000)
    expect(titles(await load(all))).toEqual(['home', 'work'])
    expect(google.state.connections).toMatchObject([{ needsReconnect: false }, {}])
    vi.setSystemTime(FIXTURE_NOW + 20 * 60_000)
    expect((await load(all))?.behind).toEqual({ [work]: readAt })
    const under = key(all)
    const last = (await google.events.get(under))!
    await google.events.set(under, {
      ...last,
      data: { ...last.data, behind: { [work]: readAt - DAY } },
    })
    expect(titles(await load(all))).toEqual(['home'])
  })

  it('has none to give when no account can be reached, and keeps what was read', async () => {
    await load()
    answerGoogle = () => {
      throw new TypeError('offline')
    }
    expect(await load()).toBeNull()
    expect(titles((await google.events.get(key()))!.data)).toEqual(['home'])
  })

  it('forgets those of a Connection that ends, here or on another device', async () => {
    await load(main(home))
    await load(main(work))
    const keys = async () =>
      Object.keys(((await kept('calendarEvents')) as { readings: object }).readings)
    expect(await keys()).toHaveLength(2)
    await google.disconnect(home)
    expect(await keys()).toEqual([key(main(work))])
    server.connections.splice(0)
    await google.refresh()
    expect(await keys()).toEqual([])
  })

  it('never writes those of a Connection that ended while they were read', async () => {
    const under = key(main(home))
    await google.disconnect(home)
    await google.events.set(under, { data: { behind: {}, events: [] }, fetchedAt: Date.now() })
    expect(await google.events.get(under)).toBeNull()
  })

  it('forgets all but those in use', async () => {
    await load(main(home))
    await load(main(work))
    await google.events.prune([key(main(work))])
    expect(await google.events.get(key(main(home)))).toBeNull()
    expect(await google.events.get(key(main(work)))).not.toBeNull()
  })
})

describe('connecting', () => {
  it('opens the page of the server, and reads the list when this tab is looked at again', async () => {
    google.watch()
    await flush()
    expect(await google.connect('widget01')).toEqual({ ok: true })
    expect(openTab).toHaveBeenCalledWith(
      expect.stringMatching(/^https:\/\/lander\.logankuzyk\.com\/google\/connect\?link=/),
    )
    const { id } = server.addConnection('home@example.com')
    expect(google.state.connections).toEqual([])
    await look('hidden')
    expect(google.state.connections).toEqual([])
    await look()
    expect(google.state.connections).toMatchObject([{ id }])

    // One tab has it, and no other after it.
    const tab = openTabWith()
    await flush()
    const taken = await Promise.all([google.takeConnected(), tab.takeConnected()])
    expect(taken.filter(Boolean)).toMatchObject([{ added: [id], known: [], widget: 'widget01' }])
    const before = lists().length
    await look()
    expect(lists()).toHaveLength(before)
  })

  it.each([
    'https://evil.example/google/connect',
    'https://lander.logankuzyk.com.evil.example/',
    'http://lander.logankuzyk.com/google/connect',
    'https://user@lander.logankuzyk.com/google/connect',
    'javascript:alert(1)',
    '/google/connect',
    7,
    undefined,
  ])('does not open %s', async (url) => {
    await google.refresh()
    server.answer = ({ path }) => (path.endsWith('/connect') ? Response.json({ url }) : undefined)
    expect(await google.connect('w')).toEqual({ error: 'unavailable', ok: false })
    expect(openTab).not.toHaveBeenCalled()
    expect(await kept('googleConnecting')).toBeFalsy()
  })

  it.each([
    [503, 'google_unavailable', 'unavailable'],
    [429, 'rate_limited', 'too-many-tries'],
    [402, 'not_paid', 'not-paid'],
    [409, 'lapsed', 'not-paid'],
    [500, 'internal_error', 'unavailable'],
  ])('says what a %s means', async (status, error, expected) => {
    await google.refresh()
    server.answer = ({ path }) =>
      path.endsWith('/connect') ? Response.json({ error }, { status }) : undefined
    expect(await google.connect('w')).toEqual({ error: expected, ok: false })
  })

  it('opens nothing for someone who signed out as it was asked', async () => {
    await google.refresh()
    const answers = hold(({ path }) => path.endsWith('/connect'))
    const connecting = google.connect('w')
    await flush()
    await account.signOut()
    answers[0]!()
    expect(await connecting).toEqual({ error: 'signed-out', ok: false })
    expect(openTab).not.toHaveBeenCalled()
    expect(await kept('googleConnecting')).toBeFalsy()
  })

  it('asks once however often it is pressed', async () => {
    await google.refresh()
    await Promise.all([google.connect('w'), google.connect('w')])
    expect(openTab).toHaveBeenCalledTimes(1)
  })

  it('believes that a Connection works again after it was connected again', async () => {
    const { id } = server.addConnection('home@example.com')
    google.watch()
    await flush()
    const before = key()
    answerGoogle = () => Response.json(makeGoogleError(401, 'authError'), { status: 401 })
    await load()
    expect(google.state.connections).toMatchObject([{ needsReconnect: true }])
    await google.connect('w')
    server.addConnection('home@example.com')
    await look()
    expect(google.state.connections).toMatchObject([{ id, needsReconnect: false }])
    // The events are read anew, and nothing is new to tick.
    expect(key()).not.toBe(before)
    expect(await google.takeConnected()).toBeNull()
  })
})

it('believes nothing of a Google account while another one is connected', async () => {
  const { id } = server.addConnection('home@example.com')
  google.watch()
  await flush()
  answerGoogle = () => Response.json(makeGoogleError(401, 'authError'), { status: 401 })
  await load()
  await google.connect('w')
  const before = key()
  server.addConnection('work@example.com')
  await look()
  expect(google.state.connections).toMatchObject([{ id, needsReconnect: true }, {}])
  expect(google.state.connections?.map(({ needsReconnect }) => needsReconnect)).toEqual([
    true,
    false,
  ])
  // Nothing was read anew for the one that was refused.
  expect(key([{ calendar: 'primary', connection: id }])).toBe(before)
})

describe('disconnecting', () => {
  it('ends it on the server and for every tab', async () => {
    const { id } = server.addConnection('home@example.com')
    await google.refresh()
    const tab = openTabWith()
    await flush()
    expect(await google.disconnect(id)).toEqual({ ok: true })
    await flush()
    expect(server.connections).toEqual([])
    expect(tab.state.connections).toEqual([])
    // Another device may have been first.
    expect(await google.disconnect(id)).toEqual({ ok: true })
  })

  it('keeps it when the server cannot be reached', async () => {
    const { id } = server.addConnection('home@example.com')
    await google.refresh()
    server.answer = () => {
      throw new TypeError('offline')
    }
    expect(await google.disconnect(id)).toEqual({ error: 'network', ok: false })
    expect(google.state.connections).toHaveLength(1)
  })
})
