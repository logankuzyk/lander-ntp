import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { exportAccount } from './accounts.js'
import { createApp } from './app.js'
import { openDatabase } from './database.js'
import { Entitlements, type SubscriptionChange } from './entitlements.js'
import type { Connection } from './googleConnections.js'
import { FakeGoogleGateway } from './googleGateway.js'
import { Seal } from './seal.js'
import { Sweeps } from './sweeps.js'

const DAY = 24 * 60 * 60 * 1000
const MINUTE = 60 * 1000
const serverUrl = 'https://lander.example.com'
const origin = 'chrome-extension://ocglhjclnhfbgbccffinhioaangigioa'
const databases: DatabaseSync[] = []
const directories: string[] = []
/** Better Auth counts sign-ins by address, over every test. */
let addresses = 0
let logged: string[]

/** A browser's cookies for the pages. */
type Browser = { cookie?: string; cookies: string[] }
const makeBrowser = (): Browser => ({ cookies: [] })

async function makeServer({ isOn = true, keys = [Buffer.alloc(32, 7)] } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'lander-google-'))
  directories.push(directory)
  const databasePath = join(directory, 'db.sqlite')
  const db = openDatabase(databasePath)
  databases.push(db)
  const time = { now: new Date('2027-01-01T00:00:00.000Z') }
  const clock = { now: () => time.now }
  const pass = (ms: number) => {
    time.now = new Date(time.now.getTime() + ms)
  }
  const mail: string[] = []
  const google = new FakeGoogleGateway()
  let current: Sweeps
  const make = (tokenKeys: Buffer[], hasGoogle = isOn, sweeps = new Sweeps(clock)) => {
    current = sweeps
    return createApp({
      clock,
      config: {
        authSecret: 'a'.repeat(32),
        databasePath,
        nodeEnv: 'test',
        port: 3000,
        serverUrl,
        trustAnyExtensionOrigin: false,
        trustedExtensionIds: ['ocglhjclnhfbgbccffinhioaangigioa'],
        trustProxyHeader: 'x-test-client-ip',
      },
      db,
      getClientAddress: () => undefined,
      ...(hasGoogle ? { google: { gateway: google, seal: new Seal(tokenKeys) } } : {}),
      mailer: { send: async ({ text }) => void mail.push(text) },
      objectStore: {
        delete: async () => undefined,
        get: async () => undefined,
        list: async () => [],
        put: async () => undefined,
      },
      sweeps,
    })
  }
  let app = await make(keys)
  const entitlements = new Entitlements(db, clock)

  const visit = async (address: string, browser: Browser) => {
    const response = await app.request(address, {
      headers: browser.cookie ? { cookie: browser.cookie } : {},
    })
    const set = response.headers.get('set-cookie')
    if (set) {
      browser.cookies.push(set)
      browser.cookie = set.split(';')[0]
    }
    return { html: await response.text(), response }
  }
  /** What the person came with to the first page. */
  const linkOf = (address: string) => new URL(address).searchParams.get('link')!
  /** Where Google leads back to once the person has answered there. */
  const answer = (html: string, query: string) => {
    const consent = html.match(/href="(https:\/\/accounts[^"]+)"/)?.[1]
    if (!consent) throw new Error('The page leads to no consent')
    return `${serverUrl}/google/callback?state=${new URL(consent).searchParams.get('state')}&${query}`
  }

  const signIn = async (email = 'person@example.com', { isPaid = true } = {}) => {
    const clientIp = `203.0.113.${(addresses += 1)}`
    const post = (path: string, body: object) =>
      app.request(`/api/auth/${path}`, {
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', origin, 'x-test-client-ip': clientIp },
        method: 'POST',
      })
    await post('email-otp/send-verification-otp', { email, type: 'sign-in' })
    const otp = mail.at(-1)?.match(/\b\d{6}\b/)?.[0]
    const token = (await post('sign-in/email-otp', { email, otp })).headers.get('set-auth-token')
    const { id } = db.prepare('SELECT id FROM user WHERE email = ?').get(email) as { id: string }
    if (isPaid) entitlements.grantComplimentary(id)
    const send = async (method: string, path = '', body?: object) => {
      const response = await app.request(`/v1${path}`, {
        ...(body ? { body: JSON.stringify(body) } : {}),
        headers: { authorization: `Bearer ${token}` },
        method,
      })
      const text = await response.text()
      return [response.status, text ? (JSON.parse(text) as unknown) : undefined] as const
    }
    const begin = async () => {
      const [status, body] = await send('POST', '/google/connect')
      expect(status).toBe(200)
      return (body as { url: string }).url
    }
    /** All of it, in a browser of its own, and what the last page says. */
    const connect = async (account = 'calendar@example.com', scopes?: string[]) => {
      const browser = makeBrowser()
      const { html } = await visit(await begin(), browser)
      const code = `code-${Math.random()}`
      google.codes.set(code, { account, scopes })
      return visit(answer(html, `code=${code}`), browser)
    }
    const list = async () => {
      const [, body] = await send('GET', '/google')
      return (body as { connections: Connection[] }).connections
    }
    const token_ = (connection: Connection, body?: object) =>
      send('POST', `/google/${connection.id}/token`, body)
    return { askToken: token_, begin, connect, id, list, send }
  }
  const rows = (table: string) => db.prepare(`SELECT * FROM ${table}`).all()
  return {
    answer,
    databasePath,
    db,
    entitlements,
    google,
    linkOf,
    pass,
    restart: async (tokenKeys = keys, hasGoogle = isOn) => {
      app = await make(tokenKeys, hasGoogle)
    },
    rows,
    signIn,
    sweep: () => current.run(),
    visit,
  }
}

const subscription = (accountId: string, over: Partial<SubscriptionChange> = {}) => ({
  accountId,
  cancelsAt: null,
  customerId: 'cus_1',
  endedAt: null,
  periodEnd: new Date('2027-02-01T00:00:00.000Z'),
  plan: 'monthly' as const,
  refundedAt: null,
  status: 'active' as const,
  subscriptionId: 'sub_1',
  ...over,
})

beforeEach(() => {
  logged = []
  for (const method of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...words) => {
      logged.push(words.map(String).join(' '))
    })
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const db of databases.splice(0)) if (db.isOpen) db.close()
  for (const directory of directories.splice(0)) rmSync(directory, { force: true, recursive: true })
})

describe('connecting a Google account', () => {
  it('says whose Lander account it is for, and then keeps the connection', async () => {
    const { answer, google, signIn, visit } = await makeServer()
    const { begin, list, send } = await signIn()
    expect(await send('GET', '/google')).toEqual([200, { connections: [], limit: 5 }])
    const browser = makeBrowser()
    const { html, response } = await visit(await begin(), browser)
    expect(response.status).toBe(200)
    expect(html).toContain('<strong>person@example.com</strong>')
    expect(html).toContain('noindex')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(browser.cookies[0]).toMatch(
      /^__Host-google=[\w-]{43}; Max-Age=600; Path=\/; HttpOnly; Secure; SameSite=Lax$/,
    )

    google.codes.set('a code', { account: 'Calendar@Example.com' })
    const done = await visit(answer(html, 'code=a+code&scope=x'), browser)
    expect(done.response.status).toBe(200)
    expect(done.html).toContain('Google Calendar is connected')
    expect(await list()).toEqual([
      {
        account: 'calendar@example.com',
        calendarKey: expect.stringMatching(/^[\w-]{43}$/),
        connected: '2027-01-01T00:00:00.000Z',
        created: '2027-01-01T00:00:00.000Z',
        id: expect.any(String),
        needsReconnect: false,
      },
    ])
  })

  it('is refused to anyone who was sent the page of Google, or whose link was opened before', async () => {
    const { answer, google, signIn, visit } = await makeServer()
    const { begin, list } = await signIn()
    const mine = makeBrowser()
    const link = await begin()
    const { html } = await visit(link, mine)
    google.codes.set('theirs', { account: 'victim@example.com' })
    for (const browser of [makeBrowser(), { cookie: '__Host-google=made-up', cookies: [] }]) {
      expect((await visit(answer(html, 'code=theirs'), browser)).html).toContain('has expired')
      expect((await visit(link, browser)).html).toContain('has expired')
    }
    // Somebody who has begun one of their own has a cookie, and it is another.
    const theirs = makeBrowser()
    await visit(await (await signIn('other@example.com')).begin(), theirs)
    expect((await visit(answer(html, 'code=theirs'), theirs)).html).toContain('has expired')
    expect(await list()).toEqual([])
    expect(google.codes.size).toBe(1)
  })

  it('is refused to whoever goes to Google past the first page, with what the link has', async () => {
    const { google, linkOf, signIn, visit } = await makeServer()
    const { begin, list } = await signIn()
    const victim = makeBrowser()
    const link = await begin()
    // A site can open the link in a browser of someone else, but cannot read the page.
    const { html } = await visit(link, victim)
    expect(html).not.toContain(linkOf(link))
    google.codes.set('theirs', { account: 'victim@example.com' })
    const forged = `${serverUrl}/google/callback?state=${linkOf(link)}&code=theirs`
    expect((await visit(forged, victim)).html).toContain('has expired')
    expect((await visit(forged.replace(/state=[^&]+&/, ''), victim)).html).toContain('has expired')
    expect(await list()).toEqual([])
    expect(google.codes.size).toBe(1)
  })

  it('works once, for ten minutes, and the page can be loaded again', async () => {
    const { answer, google, pass, signIn, visit } = await makeServer()
    const { begin, list } = await signIn()
    const browser = makeBrowser()
    const link = await begin()
    await visit(link, browser)
    const { html } = await visit(link, browser)
    google.codes.set('one', { account: 'one@example.com' })
    google.codes.set('two', { account: 'two@example.com' })
    expect((await visit(answer(html, 'code=one'), browser)).response.status).toBe(200)
    expect((await visit(answer(html, 'code=two'), browser)).html).toContain('has expired')

    const late = await visit(await begin(), browser)
    pass(10 * MINUTE)
    expect((await visit(answer(late.html, 'code=two'), browser)).html).toContain('has expired')
    expect(await list()).toHaveLength(1)
    expect((await visit(`${serverUrl}/google/connect`, browser)).html).toContain('has expired')
    expect((await visit(`${serverUrl}/google/callback?code=two`, browser)).response.status).toBe(
      400,
    )
  })

  it('keeps two apart that are begun side by side in one browser', async () => {
    const { answer, google, signIn, visit } = await makeServer()
    const { begin, list } = await signIn()
    const browser = makeBrowser()
    const first = await visit(await begin(), browser)
    const second = await visit(await begin(), browser)
    google.codes.set('one', { account: 'one@example.com' })
    google.codes.set('two', { account: 'two@example.com' })
    expect((await visit(answer(first.html, 'code=one'), browser)).response.status).toBe(200)
    expect((await visit(answer(second.html, 'code=two'), browser)).response.status).toBe(200)
    expect((await list()).map(({ account }) => account)).toEqual([
      'one@example.com',
      'two@example.com',
    ])
  })

  it.each([
    ['error=access_denied', 'You did not agree'],
    ['error=server_error', 'Google did not answer as it should'],
    ['', 'Google did not answer as it should'],
    ['code=unknown', 'Google did not answer as it should'],
  ])('says why nothing was connected: %s', async (query, words) => {
    const { answer, signIn, visit } = await makeServer()
    const { begin, list } = await signIn()
    const browser = makeBrowser()
    const { html } = await visit(await begin(), browser)
    const { html: said, response } = await visit(answer(html, query), browser)
    expect(said).toContain(words)
    expect(response.status).toBe(400)
    expect(await list()).toEqual([])
  })

  it('needs both permissions, and ends nothing at Google when one is missing', async () => {
    const { google, signIn } = await makeServer()
    const { connect, list } = await signIn()
    const only = ['https://www.googleapis.com/auth/calendar.events.readonly']
    expect((await connect('one@example.com', only)).html).toContain('needs both permissions')
    expect(await list()).toEqual([])
    expect(google.revoked).toEqual([])
  })

  it('takes the same Google account again as the same connection', async () => {
    const { google, pass, signIn } = await makeServer()
    const { askToken, connect, list } = await signIn()
    await connect()
    const [before] = await list()
    google.grants.clear()
    expect(await askToken(before!)).toEqual([409, { error: 'needs_reconnect' }])
    expect(await list()).toEqual([{ ...before, needsReconnect: true }])
    pass(MINUTE)
    await connect('CALENDAR@example.com')
    expect(await list()).toEqual([{ ...before, connected: '2027-01-01T00:01:00.000Z' }])
    expect((await askToken(before!))[0]).toBe(200)
    // Revoking the old token would have ended the new one.
    expect(google.revoked).toEqual([])
  })

  it('takes five Google accounts, and any of the five again', async () => {
    const { signIn } = await makeServer()
    const { connect, list } = await signIn()
    for (let index = 0; index < 5; index += 1) await connect(`${index}@example.com`)
    expect((await connect('5@example.com')).html).toContain('5 Google accounts')
    expect((await connect('3@example.com')).response.status).toBe(200)
    expect(await list()).toHaveLength(5)
  })

  it('is refused when the plan or the account ends on the way', async () => {
    const { db, entitlements, google, rows, signIn } = await makeServer()
    const { connect, id } = await signIn()
    const { mainCalendar } = google
    google.mainCalendar = async (token) => {
      entitlements.revokeComplimentary(id)
      return mainCalendar.call(google, token)
    }
    expect((await connect()).html).toContain('is a part of Lander Plus')
    entitlements.grantComplimentary(id)
    google.mainCalendar = async (token) => {
      db.prepare('DELETE FROM user WHERE id = ?').run(id)
      return mainCalendar.call(google, token)
    }
    expect((await connect()).response.status).toBe(400)
    expect(rows('google_connection')).toEqual([])
  })

  it('is begun 30 times an hour at most', async () => {
    const { signIn } = await makeServer()
    const { begin, send } = await signIn()
    for (let index = 0; index < 30; index += 1) await begin()
    expect(await send('POST', '/google/connect')).toEqual([429, { error: 'rate_limited' }])
  })
})

describe('who may', () => {
  it('is an account that pays, on a server with Google', async () => {
    const free = await (await makeServer()).signIn('person@example.com', { isPaid: false })
    expect(await free.send('POST', '/google/connect')).toEqual([402, { error: 'not_paid' }])
    expect(await free.send('POST', '/google/x/token')).toEqual([402, { error: 'not_paid' }])
    const off = await makeServer({ isOn: false })
    const paid = await off.signIn()
    expect(await paid.send('POST', '/google/connect')).toEqual([
      503,
      { error: 'google_unavailable' },
    ])
    expect(await paid.list()).toEqual([])
    const { html } = await off.visit(`${serverUrl}/google/connect?link=x`, makeBrowser())
    expect(html).toContain('has expired')
  })

  it('is nobody without a session', async () => {
    const { visit } = await makeServer()
    expect((await visit('/v1/google', makeBrowser())).response.status).toBe(401)
  })

  it('has another account’s connection look as if there were none', async () => {
    const { google, signIn } = await makeServer()
    const { connect, list } = await signIn()
    await connect()
    const [connection] = await list()
    const other = await signIn('other@example.com')
    for (const id of [connection!.id, 'made-up']) {
      const missing = [404, { error: 'not_found' }]
      expect(await other.askToken({ ...connection!, id })).toEqual(missing)
      expect(await other.send('DELETE', `/google/${id}`)).toEqual(missing)
    }
    expect(await list()).toEqual([connection])
    expect(google.revoked).toEqual([])
  })
})

describe('an access token', () => {
  const makeConnected = async () => {
    const server = await makeServer()
    const person = await server.signIn()
    await person.connect()
    const [connection] = await person.list()
    const refresh = vi.spyOn(server.google, 'refresh')
    const ask = async (body?: object) => {
      const [status, answer] = await person.askToken(connection!, body)
      expect(status).toBe(200)
      return answer as { accessToken: string; expiresAt: string }
    }
    return { ...server, ask, connection: connection!, person, refresh }
  }

  it('is kept until five minutes before it ends', async () => {
    const { ask, pass, refresh } = await makeConnected()
    const first = await ask()
    expect(first).toEqual({
      accessToken: expect.stringMatching(/^access-/),
      expiresAt: '2027-01-01T01:00:00.000Z',
    })
    pass(54 * MINUTE)
    expect(await ask()).toEqual(first)
    pass(MINUTE)
    expect((await ask()).accessToken).not.toBe(first.accessToken)
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it('is another when a fresh one is asked for, but not in the same half minute', async () => {
    const { ask, pass, refresh } = await makeConnected()
    const first = await ask()
    pass(29_000)
    expect(await ask({ fresh: true })).toEqual(first)
    pass(1000)
    expect((await ask({ fresh: true })).accessToken).not.toBe(first.accessToken)
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it('is asked for once when many want it', async () => {
    const { ask, refresh } = await makeConnected()
    let release = () => undefined as void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    refresh.mockImplementation(async () => {
      await held
      return { expiresInSeconds: 3600, token: 'the one' }
    })
    const answers = [ask(), ask(), ask({ fresh: true })]
    await vi.waitFor(() => expect(refresh).toHaveBeenCalled())
    // Time for the others to have come as far.
    await new Promise((resolve) => setTimeout(resolve, 20))
    release()
    expect(new Set((await Promise.all(answers)).map((one) => one.accessToken)).size).toBe(1)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('is not of the old connection once it is made again', async () => {
    const { ask, person, refresh } = await makeConnected()
    refresh.mockImplementationOnce(async () => {
      await person.connect()
      return { expiresInSeconds: 3600, token: 'of the old one' }
    })
    await ask()
    expect((await ask()).accessToken).toMatch(/^access-/)
  })

  it('is not to be had while Google does not answer, and is after', async () => {
    const { ask, connection, google, person } = await makeConnected()
    google.isDown = true
    expect(await person.askToken(connection)).toEqual([503, { error: 'google_unavailable' }])
    expect(await person.list()).toEqual([connection])
    google.isDown = false
    await ask()
  })

  it('leaves a connection that was made again while Google refused the old one', async () => {
    const { connection, google, person, refresh } = await makeConnected()
    refresh.mockImplementationOnce(async () => {
      await person.connect()
      return 'refused'
    })
    expect(await person.askToken(connection)).toEqual([409, { error: 'needs_reconnect' }])
    expect(await person.list()).toEqual([connection])
    expect(google.revoked).toEqual([])
    expect((await person.askToken(connection))[0]).toBe(200)
  })

  it('is given to nobody who disconnected meanwhile, and is not kept', async () => {
    const { connection, google, person, refresh } = await makeConnected()
    refresh.mockImplementationOnce(async () => {
      await person.send('DELETE', `/google/${connection.id}`)
      return { expiresInSeconds: 3600, token: 'too late' }
    })
    expect(await person.askToken(connection)).toEqual([404, { error: 'not_found' }])
    expect(google.revoked).toHaveLength(1)
  })

  it('is given 300 times an hour to a device', async () => {
    const { ask, connection, person } = await makeConnected()
    for (let index = 0; index < 300; index += 1) await ask()
    expect(await person.askToken(connection)).toEqual([429, { error: 'rate_limited' }])
  })
})

describe('what is stored', () => {
  it('has no token that can be read, in the database or a copy of it', async () => {
    const { databasePath, db, google, signIn } = await makeServer()
    const { askToken, connect, list } = await signIn()
    await connect()
    await askToken((await list())[0]!)
    const copy = `${databasePath}.copy`
    db.exec(`VACUUM INTO '${copy}'`)
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    const [token] = [...google.grants.keys()]
    expect(token).toMatch(/^refresh-/)
    for (const path of [databasePath, copy]) {
      const bytes = readFileSync(path).toString('latin1')
      expect(bytes).toContain('calendar@example.com')
      expect(bytes).not.toContain(token)
      expect(bytes).not.toContain('access-')
    }
    expect(logged.join()).not.toMatch(/refresh-|access-|calendar@/)
  })

  it('is opened by an older key, and asks to connect again when that is gone', async () => {
    const [old, next] = [Buffer.alloc(32, 7), Buffer.alloc(32, 8)]
    const { restart, signIn } = await makeServer({ keys: [old] })
    const { askToken, connect, list } = await signIn()
    await connect()
    const [connection] = await list()
    await restart([next, old])
    expect((await askToken(connection!))[0]).toBe(200)
    await restart([next])
    expect((await list())[0]?.calendarKey).toBeNull()
    expect(await askToken(connection!)).toEqual([409, { error: 'needs_reconnect' }])
    expect(logged.join()).toContain('Its key is not in the settings')
    // Connecting again puts all of it right, under the key there is.
    await connect()
    const [again] = await list()
    expect(again).toEqual({ ...connection, calendarKey: expect.stringMatching(/^[\w-]{43}$/) })
    expect(again!.calendarKey).not.toBe(connection!.calendarKey)
    expect((await askToken(again!))[0]).toBe(200)
  })

  it('has the key of the calendars encrypted too, which every device gets and no other account', async () => {
    const { databasePath, db, signIn } = await makeServer()
    const one = await signIn()
    const again = await signIn()
    const other = await signIn('other@example.com')
    for (const person of [one, other]) await person.connect()
    const [key] = (await one.list()).map(({ calendarKey }) => calendarKey)
    expect((await again.list())[0]?.calendarKey).toBe(key)
    expect((await other.list())[0]?.calendarKey).not.toBe(key)
    // Connected again, so that the calendars chosen before still count.
    await one.connect()
    expect((await one.list())[0]?.calendarKey).toBe(key)
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    expect(readFileSync(databasePath).toString('latin1')).not.toContain(key)
    expect(logged.join()).not.toContain(key)
  })

  it('is in the export, with no token', async () => {
    const { db, signIn } = await makeServer()
    const { connect, list } = await signIn()
    await connect()
    const exported = exportAccount(db, 'person@example.com')
    const [connection] = await list()
    expect(exported?.googleConnections).toEqual([{ ...connection, calendarKey: undefined }])
    expect(JSON.stringify(exported)).not.toMatch(/token|calendarKey/)
  })
})

describe('disconnecting', () => {
  it('is done at once, and has Google revoke it', async () => {
    const { google, rows, signIn } = await makeServer()
    const { connect, list, send } = await signIn()
    await connect()
    const [connection] = await list()
    expect(await send('DELETE', `/google/${connection!.id}`)).toEqual([204, undefined])
    expect(await list()).toEqual([])
    expect(google.revoked).toHaveLength(1)
    expect(rows('google_revocation')).toEqual([])
  })

  it('is done though Google does not answer, which then hears of it at night', async () => {
    const { google, rows, signIn, sweep } = await makeServer()
    const { connect, list, send } = await signIn()
    await connect('one@example.com')
    await connect('two@example.com')
    google.isDown = true
    for (const { id } of await list()) expect((await send('DELETE', `/google/${id}`))[0]).toBe(204)
    expect(await list()).toEqual([])
    google.isDown = false
    // One that fails keeps none of the others waiting.
    vi.spyOn(google, 'revoke').mockRejectedValueOnce(new Error('only this one'))
    await sweep()
    expect(rows('google_revocation')).toHaveLength(1)
    await sweep()
    expect(rows('google_revocation')).toEqual([])
    expect(google.revoked).toHaveLength(2)
  })

  it('leaves the Google account its grant while another Lander account has it', async () => {
    const { google, rows, signIn } = await makeServer()
    const one = await signIn()
    const two = await signIn('other@example.com')
    await one.connect()
    await two.connect()
    await one.send('DELETE', `/google/${(await one.list())[0]!.id}`)
    expect(google.revoked).toEqual([])
    // The other's own token ends the grant, so this one's is not kept for it.
    expect(rows('google_revocation')).toEqual([])
    const [left] = await two.list()
    expect((await two.askToken(left!))[0]).toBe(200)
    await two.send('DELETE', `/google/${left!.id}`)
    expect(google.grants.size).toBe(0)
    expect(rows('google_revocation')).toEqual([])
  })

  it('is not kept from Google by a connection of the same account that is dead', async () => {
    const { google, rows, signIn } = await makeServer()
    const one = await signIn()
    const two = await signIn('other@example.com')
    await one.connect()
    google.grants.clear()
    await one.askToken((await one.list())[0]!)
    await two.connect()
    await two.send('DELETE', `/google/${(await two.list())[0]!.id}`)
    expect(google.grants.size).toBe(0)
    expect(rows('google_revocation')).toEqual([])
  })

  it('waits for the key when it is missing, and gives up after 180 days', async () => {
    const [key, wrong] = [Buffer.alloc(32, 7), Buffer.alloc(32, 8)]
    const { google, pass, restart, rows, signIn, sweep } = await makeServer({ keys: [key] })
    const { connect, list, send } = await signIn()
    await connect('one@example.com')
    await connect('two@example.com')
    await restart([wrong])
    const [first, second] = await list()
    await send('DELETE', `/google/${first!.id}`)
    expect(rows('google_revocation')).toHaveLength(1)
    await restart([key])
    await sweep()
    expect(google.revoked).toHaveLength(1)
    expect(rows('google_revocation')).toEqual([])

    await restart([wrong])
    await send('DELETE', `/google/${second!.id}`)
    await sweep()
    pass(180 * DAY)
    await sweep()
    expect(rows('google_revocation')).toHaveLength(1)
    pass(1)
    await sweep()
    expect(rows('google_revocation')).toEqual([])
  })

  it('takes its turn with a connecting, so that Google ends nothing just agreed to', async () => {
    const { google, signIn } = await makeServer()
    const one = await signIn()
    const two = await signIn('other@example.com')
    await one.connect()
    const { mainCalendar } = google
    let isDisconnected: Promise<unknown> | undefined
    google.mainCalendar = async (token) => {
      isDisconnected ??= one.list().then(([left]) => one.send('DELETE', `/google/${left!.id}`))
      await new Promise((resolve) => setTimeout(resolve, 20))
      return mainCalendar.call(google, token)
    }
    await two.connect()
    await isDisconnected
    expect((await two.askToken((await two.list())[0]!))[0]).toBe(200)
    expect(google.revoked).toEqual([])
  })

  it('comes with deleting the account', async () => {
    const { google, rows, signIn } = await makeServer()
    const { connect, send } = await signIn()
    await connect('one@example.com')
    await connect('two@example.com')
    expect((await send('DELETE', '/account'))[0]).toBe(204)
    expect(google.revoked).toHaveLength(2)
    expect(rows('google_connection')).toEqual([])
    expect(rows('google_revocation')).toEqual([])
  })
})

describe('a Lapse', () => {
  const makeLapsed = async () => {
    const server = await makeServer()
    const person = await server.signIn('person@example.com', { isPaid: false })
    server.entitlements.record(subscription(person.id))
    await person.connect('one@example.com')
    await person.connect('two@example.com')
    const connections = await person.list()
    server.entitlements.record(
      subscription(person.id, { endedAt: new Date('2027-01-01T00:00:00.000Z'), status: 'ended' }),
    )
    return { ...server, connections, person }
  }

  it('pauses every connection for 30 days, and says until when', async () => {
    const { connections, google, pass, person, sweep } = await makeLapsed()
    pass(29 * DAY)
    await sweep()
    expect(await person.list()).toEqual(connections)
    const paused = [409, { error: 'lapsed', revokeAt: '2027-01-31T00:00:00.000Z' }]
    for (const connection of connections) expect(await person.askToken(connection)).toEqual(paused)
    expect(await person.send('POST', '/google/connect')).toEqual(paused)
    expect(google.revoked).toEqual([])
  })

  it('brings them back when the account pays again in time', async () => {
    const { connections, entitlements, pass, person, sweep } = await makeLapsed()
    pass(10 * DAY)
    entitlements.record(subscription(person.id, { subscriptionId: 'sub_2' }))
    await sweep()
    for (const connection of connections) expect((await person.askToken(connection))[0]).toBe(200)
  })

  it('ends them after 30 days on a server that has Google no more', async () => {
    const { pass, person, restart, rows, sweep } = await makeLapsed()
    await restart(undefined, false)
    pass(30 * DAY)
    await sweep()
    expect(await person.list()).toEqual([])
    expect(rows('google_revocation')).toHaveLength(2)
  })

  it('ends them all after 30 days', async () => {
    const { connections, entitlements, google, pass, person, rows, sweep } = await makeLapsed()
    pass(30 * DAY)
    await sweep()
    expect(await person.list()).toEqual([])
    expect(google.revoked).toHaveLength(2)
    expect(rows('google_revocation')).toEqual([])
    entitlements.record(subscription(person.id, { subscriptionId: 'sub_2' }))
    expect(await person.askToken(connections[0]!)).toEqual([404, { error: 'not_found' }])
  })
})

it('stops a sweep at once, and touches the database no more', async () => {
  const { db, google, signIn } = await makeServer()
  const { connect, id } = await signIn()
  await connect()
  db.prepare('DELETE FROM google_connection WHERE user_id = ?').run(id)
  let release = () => undefined as void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const revoke = vi.spyOn(google, 'revoke').mockReturnValue(held)
  const { GoogleConnections } = await import('./googleConnections.js')
  const connections = new GoogleConnections({
    clock: { now: () => new Date() },
    db,
    entitlements: new Entitlements(db),
    google: { gateway: google, seal: new Seal([Buffer.alloc(32, 7)]) },
  })
  const stopping = new AbortController()
  const swept = connections.sweep(stopping.signal)
  await vi.waitFor(() => expect(revoke).toHaveBeenCalled())
  const prepare = vi.spyOn(db, 'prepare')
  stopping.abort(new Error('stopping'))
  await swept
  release()
  await new Promise((resolve) => setTimeout(resolve, 5))
  expect(prepare).not.toHaveBeenCalled()
})
