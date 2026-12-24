import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { type Entitlement, isEntitlement, NO_ENTITLEMENT } from '@/billing/shared/entitlement.js'
import { SYNC_LAYOUT } from '@/sync/shapes/fixtures.js'

import { createApp } from './app.js'
import { Entitlements, type SubscriptionChange } from './entitlements.js'
import { GoogleConnections } from './googleConnections.js'
import { FakeGoogleGateway } from './googleGateway.js'
import { FakeImageProcessor } from './images.js'
import { Photos } from './photos.js'
import { Seal } from './seal.js'

const EMAIL = 'person@example.com'
const origin = 'chrome-extension://ocglhjclnhfbgbccffinhioaangigioa'
const databases: DatabaseSync[] = []
/** Better Auth counts sign-ins by address, over every test. */
let addresses = 0

const day = (count: number) => new Date(Date.UTC(2026, 0, 1 + count))
const iso = (count: number) => day(count).toISOString()

type Snapshot = {
  entitlement: Entitlement
  items: object
  preview: boolean
  rev: number
  tag: string
}

const google = new FakeGoogleGateway()
const objectStore = {
  delete: async () => undefined,
  get: async () => undefined,
  list: async () => [],
  put: async () => undefined,
}

async function makeServer() {
  const db = new DatabaseSync(':memory:')
  databases.push(db)
  const time = { now: day(0) }
  const clock = { now: () => time.now }
  const mail: string[] = []
  const app = await createApp({
    clock,
    config: {
      authSecret: 'a'.repeat(32),
      databasePath: ':memory:',
      nodeEnv: 'test',
      port: 3000,
      serverUrl: 'http://localhost:3000',
      trustAnyExtensionOrigin: false,
      trustedExtensionIds: ['ocglhjclnhfbgbccffinhioaangigioa'],
      trustProxyHeader: 'x-test-client-ip',
    },
    db,
    getClientAddress: (context) => new URL(context.req.url).hostname,
    google: { gateway: google, seal: new Seal([Buffer.alloc(32)]) },
    mailer: {
      send: async ({ text }) => {
        mail.push(text)
      },
    },
    objectStore,
    photos: { images: new FakeImageProcessor(), store: objectStore },
  })
  const entitlements = new Entitlements(db, clock)

  const signIn = async (email = EMAIL) => {
    const clientIp = `198.51.100.${(addresses += 1)}`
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
    const request = (path: string, init: RequestInit = {}) =>
      app.request(path, {
        ...init,
        headers: { ...init.headers, authorization: `Bearer ${token}`, origin },
      })
    return {
      id,
      me: async () => (await (await request('/v1/me')).json()) as Record<string, unknown>,
      request,
      sync: async () => (await (await request('/v1/sync')).json()) as Snapshot,
      syncSince: (tag: string) => request('/v1/sync', { headers: { 'if-none-match': `"${tag}"` } }),
    }
  }
  return { db, entitlements, signIn, time }
}

type Server = Awaited<ReturnType<typeof makeServer>>
type Account = Awaited<ReturnType<Server['signIn']>>

let server: Server
let account: Account

const change = (over: Partial<SubscriptionChange> = {}): SubscriptionChange => ({
  accountId: account.id,
  cancelsAt: null,
  customerId: 'cus_1',
  endedAt: null,
  periodEnd: day(30),
  plan: 'yearly',
  refundedAt: null,
  status: 'active',
  subscriptionId: 'sub_1',
  ...over,
})
const record = (over: Partial<SubscriptionChange> = {}) => server.entitlements.record(change(over))

/** The view, as both routes give it. */
const seen = async () => {
  const { entitlement } = await account.sync()
  expect((await account.me()).entitlement).toEqual(entitlement)
  expect(server.entitlements.view(account.id)).toEqual(entitlement)
  expect(isEntitlement(entitlement)).toBe(true)
  return entitlement
}

const active = (over: Partial<Entitlement> = {}): Entitlement => ({
  cancelsAt: null,
  endedAt: null,
  periodEnd: iso(30),
  plan: 'yearly',
  state: 'active',
  v: 1,
  ...over,
})
const complimentary = active({ periodEnd: null, plan: 'complimentary' })
const ended = (at: number, over: Partial<Entitlement> = {}) =>
  active({ endedAt: iso(at), state: 'ended', ...over })

beforeEach(async () => {
  // Better Auth goes by the real one.
  vi.useFakeTimers({ now: day(0), toFake: ['Date'] })
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
  server = await makeServer()
  account = await server.signIn()
})

afterEach(() => {
  for (const db of databases.splice(0)) db.close()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the entitlement of an account', () => {
  it('is none before anything is paid', async () => {
    expect(await seen()).toEqual(NO_ENTITLEMENT)
    expect(await account.me()).toMatchObject({ limit: 3, preview: false })
  })

  it.each<[string, Partial<SubscriptionChange>, Entitlement]>([
    ['active', {}, active()],
    ['active, billed monthly', { plan: 'monthly' }, active({ plan: 'monthly' })],
    ['cancelling', { cancelsAt: day(30) }, active({ cancelsAt: iso(30) })],
    ['past due', { status: 'past_due' }, active({ state: 'past_due' })],
    ['ended', { cancelsAt: day(5), endedAt: day(5), status: 'ended' }, ended(5)],
    ['not paid yet', { status: 'incomplete' }, NO_ENTITLEMENT],
    ['refunded', { refundedAt: day(3) }, ended(3)],
    ['refunded, then ended', { endedAt: day(4), refundedAt: day(3), status: 'ended' }, ended(3)],
    ['ended, then refunded', { endedAt: day(2), refundedAt: day(3), status: 'ended' }, ended(2)],
  ])('follows a subscription that is %s', async (_name, over, expected) => {
    record(over)
    expect(await seen()).toEqual(expected)
  })

  it('goes by its rows and not by the time', async () => {
    record({ cancelsAt: day(30) })
    const { tag } = await account.sync()
    server.time.now = day(40)
    expect(await seen()).toEqual(active({ cancelsAt: iso(30) }))
    expect((await account.syncSince(tag)).status).toBe(304)
  })

  const one = { customerId: 'cus_2', subscriptionId: 'sub_2' }
  const lapsed = (at: number) => ({ endedAt: day(at), status: 'ended' as const })
  it.each<[string, Partial<SubscriptionChange>, Partial<SubscriptionChange>, Entitlement]>([
    [
      'active over past due',
      { plan: 'monthly' },
      { periodEnd: day(90), status: 'past_due' },
      active({ plan: 'monthly' }),
    ],
    ['active over ended', { plan: 'monthly' }, lapsed(5), active({ plan: 'monthly' })],
    ['past due over ended', { status: 'past_due' }, lapsed(5), active({ state: 'past_due' })],
    ['ended over not paid yet', lapsed(5), { status: 'incomplete' }, ended(5)],
    [
      'the later period end, of two active',
      { periodEnd: day(60) },
      { periodEnd: day(30) },
      active({ periodEnd: iso(60) }),
    ],
    [
      'the later period end, of two past due',
      { periodEnd: day(60), status: 'past_due' },
      { periodEnd: day(30), status: 'past_due' },
      active({ periodEnd: iso(60), state: 'past_due' }),
    ],
    [
      'the later end, of two ended',
      { ...lapsed(9), periodEnd: day(10) },
      { ...lapsed(5), periodEnd: day(60) },
      ended(9, { periodEnd: iso(10) }),
    ],
  ])('takes %s, in either order', async (_name, winner, loser, expected) => {
    record(winner)
    record({ ...one, ...loser })
    expect(await seen()).toEqual(expected)
    const other = await server.signIn('other@example.com')
    record({ ...loser, accountId: other.id, subscriptionId: 'sub_3' })
    record({ ...winner, accountId: other.id, subscriptionId: 'sub_4' })
    expect((await other.sync()).entitlement).toEqual(expected)
  })

  it('keeps a refunded subscription ended, whatever a later snapshot says', async () => {
    record()
    record({ refundedAt: day(3) })
    record({ periodEnd: day(60) })
    expect(await seen()).toEqual(ended(3, { periodEnd: iso(60) }))
    record({ periodEnd: day(90), refundedAt: day(8) })
    expect(await seen()).toEqual(ended(3, { periodEnd: iso(90) }))
  })

  it('starts again with a new subscription after a refund', async () => {
    record({ refundedAt: day(3) })
    record({ ...one, periodEnd: day(60) })
    expect(await seen()).toEqual(active({ periodEnd: iso(60) }))
  })
})

describe('a complimentary plan', () => {
  it('is given, revoked and given again', async () => {
    const { entitlements, time } = server
    expect(entitlements.revokeComplimentary(account.id)).toBe(false)
    expect(entitlements.grantComplimentary(account.id, 'A friend')).toBe(true)
    expect(await seen()).toEqual(complimentary)
    time.now = day(2)
    expect(entitlements.revokeComplimentary(account.id)).toBe(true)
    const revoked = ended(2, { periodEnd: null, plan: 'complimentary' })
    expect(await seen()).toEqual(revoked)
    time.now = day(4)
    expect(entitlements.revokeComplimentary(account.id)).toBe(false)
    expect(await seen()).toEqual(revoked)
    expect(entitlements.grantComplimentary(account.id)).toBe(true)
    expect(entitlements.grantComplimentary(account.id)).toBe(false)
    expect(await seen()).toEqual(complimentary)
    entitlements.revokeComplimentary(account.id)
    expect(await seen()).toEqual(ended(4, { periodEnd: null, plan: 'complimentary' }))
  })

  it.each<[string, Partial<SubscriptionChange>, Entitlement]>([
    ['gives way to an active subscription', {}, active()],
    ['gives way to one with no period end', { periodEnd: null }, active({ periodEnd: null })],
    ['covers one that is past due', { status: 'past_due' }, complimentary],
    ['covers one that ended', { endedAt: day(5), status: 'ended' }, complimentary],
    ['covers one that was refunded', { refundedAt: day(5) }, complimentary],
    ['covers one not paid yet', { status: 'incomplete' }, complimentary],
  ])('%s', async (_name, over, expected) => {
    server.entitlements.grantComplimentary(account.id)
    record(over)
    expect(await seen()).toEqual(expected)
  })

  it.each([
    ['the subscription, when that ended later', 5, ended(5)],
    ['the grant, when that ended later', 1, ended(2, { periodEnd: null, plan: 'complimentary' })],
  ])('once revoked, leaves the Lapse of %s', async (_name, at, expected) => {
    server.entitlements.grantComplimentary(account.id)
    record({ endedAt: day(at), status: 'ended' })
    server.time.now = day(2)
    server.entitlements.revokeComplimentary(account.id)
    expect(await seen()).toEqual(expected)
  })
})

describe('the tag of a sync read', () => {
  it('changes with the entitlement alone, and not when nothing did', async () => {
    await account.request('/v1/sync/layout', {
      body: JSON.stringify({ value: SYNC_LAYOUT }),
      headers: { 'content-type': 'application/json' },
      method: 'PUT',
    })
    const before = await account.sync()
    expect(before.tag).toMatch(/\.1\.0$/)
    const unchanged = await account.syncSince(before.tag)
    expect(unchanged.status).toBe(304)
    expect(unchanged.headers.get('etag')).toBe(`"${before.tag}"`)

    expect(record()).toBe(true)
    const response = await account.syncSince(before.tag)
    expect(response.status).toBe(200)
    const after = (await response.json()) as Snapshot
    expect(response.headers.get('etag')).toBe(`"${after.tag}"`)
    expect(after).toEqual({
      ...before,
      entitlement: active(),
      tag: before.tag.replace(/\.0$/, '.1'),
    })
    expect((await account.syncSince(after.tag)).status).toBe(304)
  })

  it('brings a change of the preview mark', async () => {
    const before = await account.sync()
    server.entitlements.markPreview(account.id)
    const response = await account.syncSince(before.tag)
    expect(response.status).toBe(200)
    expect([before, await response.json()]).toMatchObject([{ preview: false }, { preview: true }])
  })

  it.each<[string, Partial<SubscriptionChange>]>([
    ['active', {}],
    ['ended', { endedAt: day(5), status: 'ended' }],
    ['refunded', { refundedAt: day(5) }],
  ])('stays when the same %s snapshot is written every night', async (_name, over) => {
    record(over)
    const { tag } = await account.sync()
    server.time.now = day(1)
    expect(record(over)).toBe(false)
    expect((await account.syncSince(tag)).status).toBe(304)
  })

  it('stays when a snapshot only lacks the refund that is recorded', async () => {
    record({ refundedAt: day(5) })
    expect(record()).toBe(false)
    expect(server.entitlements.rev(account.id)).toBe(1)
  })

  it.each<[string, Partial<SubscriptionChange>]>([
    ['cancelsAt', { cancelsAt: day(9) }],
    ['customerId', { customerId: 'cus_9' }],
    ['endedAt', { endedAt: day(9) }],
    ['periodEnd', { periodEnd: null }],
    ['plan', { plan: 'monthly' }],
    ['refundedAt', { refundedAt: day(9) }],
    ['status', { status: 'past_due' }],
  ])('counts a change of %s alone', (_name, over) => {
    record()
    expect(record(over)).toBe(true)
    expect(server.entitlements.rev(account.id)).toBe(2)
  })

  it('counts each write that changed something, once', () => {
    const { entitlements } = server
    const writes = [
      () => entitlements.markPreview(account.id),
      () => entitlements.unmarkPreview(account.id),
      () => entitlements.grantComplimentary(account.id),
      () => entitlements.revokeComplimentary(account.id),
    ]
    for (const [index, write] of writes.entries()) {
      expect([write(), write()]).toEqual([true, false])
      expect(entitlements.rev(account.id)).toBe(index + 1)
    }
  })
})

describe('whose rows they are', () => {
  it('shows an account nothing of another', async () => {
    const { entitlements } = server
    const other = await server.signIn('other@example.com')
    const { tag } = await other.sync()
    record()
    entitlements.grantComplimentary(account.id)
    entitlements.markPreview(account.id)

    expect((await other.syncSince(tag)).status).toBe(304)
    expect(await other.me()).toMatchObject({ entitlement: NO_ENTITLEMENT, preview: false })
    expect(entitlements.forExport(other.id)).toEqual({
      entitlement: NO_ENTITLEMENT,
      preview: false,
      subscriptionIds: [],
    })
    expect(entitlements.revokeComplimentary(other.id)).toBe(false)
    expect(entitlements.unmarkPreview(other.id)).toBe(false)
    expect(await account.me()).toMatchObject({ entitlement: active(), preview: true })
  })

  it('refuses a subscription that is of another account, and changes nothing', async () => {
    const other = await server.signIn('other@example.com')
    record()
    expect(() => record({ accountId: other.id })).toThrow('another account')
    expect(server.entitlements.rev(other.id)).toBe(0)
    expect(await seen()).toEqual(active())
  })

  it('writes nothing for an account that is not there', () => {
    expect(() => record({ accountId: 'nobody' })).toThrow()
    expect(server.entitlements.rev('nobody')).toBe(0)
    // The failed write left no transaction open.
    expect(record()).toBe(true)
  })

  it('leaves no row in any table when the account is deleted', async () => {
    const { db, entitlements } = server
    await account.request('/v1/sync/layout', {
      body: JSON.stringify({ edit: { id: 'one' }, value: SYNC_LAYOUT }),
      headers: { 'content-type': 'application/json' },
      method: 'PUT',
    })
    await account.request('/v1/sync/icon:abcd1234', {
      body: JSON.stringify({ value: { data: 'data:image/webp;base64,YQ==', v: 1 } }),
      headers: { 'content-type': 'application/json' },
      method: 'PUT',
    })
    // Closed, as this server has no Stripe to cancel it.
    entitlements.record(change(), { closed: true, version: 0 })
    entitlements.grantComplimentary(account.id)
    entitlements.markPreview(account.id)
    const photos = new Photos({
      db,
      entitlements,
      images: new FakeImageProcessor(),
      store: objectStore,
      totalBytes: 10_000,
    })
    expect(await photos.add(account.id, new Uint8Array())).toMatchObject({ width: 2560 })
    photos.block(account.id)
    const connections = new GoogleConnections({
      clock: { now: () => server.time.now },
      db,
      entitlements,
      google: { gateway: google, seal: new Seal([Buffer.alloc(32)]) },
    })
    for (const code of ['one', 'two']) {
      google.codes.set(code, { account: `${code}@example.com` })
      expect(await connections.connect(account.id, code)).toBe('connected')
    }
    // One that Google has not revoked yet.
    db.exec("DELETE FROM google_connection WHERE google_account = 'one@example.com'")
    // The files of a photo deleted before, which the store has not deleted yet.
    db.exec("INSERT INTO own_photo_file VALUES ('own-1', 1, 0)")
    const tables = (
      db
        .prepare(
          `SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
           AND name NOT IN ('deleted_account', 'server_migrations')`,
        )
        .all() as { name: string }[]
    ).map(({ name }) => name)
    const filled = () => tables.filter((name) => db.prepare(`SELECT 1 FROM "${name}"`).get())
    // A table added later needs a row here, or this would not show that it is emptied. Better Auth
    // fills neither of these two for someone who is signed in by a code.
    const unused = ['account', 'verification']
    expect(filled().sort()).toEqual(tables.filter((name) => !unused.includes(name)).sort())

    expect((await account.request('/v1/account', { method: 'DELETE' })).status).toBe(204)
    expect(filled()).toEqual([])
  })
})

describe('the devices it allows', () => {
  /** Thirteen minutes apart, for the limit of five emails an hour to one address. */
  const signInLater = () => {
    server.time.now = new Date(server.time.now.getTime() + 13 * 60 * 1000)
    vi.setSystemTime(server.time.now)
    return server.signIn()
  }
  const signInUntil = async (count: number) => {
    const devices = [account]
    while (devices.length < count) devices.push(await signInLater())
    return devices
  }
  const listed = async (device: Account) =>
    (await (await device.request('/v1/devices')).json()) as {
      devices: { current: boolean; id: string }[]
      limit: number
      mustRemove: number
      pending: boolean
    }
  const lapse = () => record({ endedAt: day(1), status: 'ended' })

  it('are three, then ten once paid, then three again after a Lapse', async () => {
    const limits = async () => [(await account.me()).limit, (await listed(account)).limit]
    expect(await limits()).toEqual([3, 3])
    record()
    expect(await limits()).toEqual([10, 10])
    record({ status: 'past_due' })
    expect(await limits()).toEqual([10, 10])
    lapse()
    expect(await limits()).toEqual([3, 3])
    server.entitlements.grantComplimentary(account.id)
    expect(await limits()).toEqual([10, 10])
  })

  it('has the fourth device wait on a free account', async () => {
    const fourth = (await signInUntil(4))[3]!
    expect(await fourth.me()).toMatchObject({ limit: 3, pending: true })
    expect(await listed(fourth)).toMatchObject({ limit: 3, mustRemove: 1, pending: true })
    expect(await listed(account)).toMatchObject({ mustRemove: 0, pending: false })
    expect((await fourth.request('/v1/sync')).status).toBe(403)
  })

  it.each(['active', 'past_due'] as const)(
    'lets in ten and has the eleventh wait when the plan is %s',
    async (status) => {
      record({ status })
      const devices = await signInUntil(11)
      const synced = devices.map(async (device) => (await device.request('/v1/sync')).status)
      expect(await Promise.all(synced)).toEqual([...Array<number>(10).fill(200), 403])
      expect(await listed(devices[10]!)).toMatchObject({ limit: 10, mustRemove: 1, pending: true })
    },
  )

  it('signs nobody out at a Lapse, and lets a new device in once there are under three', async () => {
    record()
    const devices = await signInUntil(7)
    lapse()
    for (const device of devices) expect((await device.request('/v1/sync')).status).toBe(200)

    const added = await signInLater()
    for (const [index, mustRemove] of [5, 4, 3, 2, 1].entries()) {
      expect(await listed(added)).toMatchObject({ limit: 3, mustRemove, pending: true })
      expect((await added.request('/v1/sync')).status).toBe(403)
      const id = String((await devices[index]!.me()).deviceId)
      await added.request(`/v1/devices/${id}`, { method: 'DELETE' })
    }
    expect(await listed(added)).toMatchObject({ limit: 3, mustRemove: 0, pending: false })
    expect((await added.request('/v1/sync')).status).toBe(200)
  })
})

it('answers /v1/me to a device that waits for a place', async () => {
  record({ endedAt: day(0), status: 'ended' })
  server.entitlements.markPreview(account.id)
  await server.signIn()
  await server.signIn()
  const waiting = await server.signIn()
  expect(await waiting.me()).toMatchObject({
    entitlement: ended(0),
    limit: 3,
    pending: true,
    preview: true,
  })
  expect((await waiting.request('/v1/sync')).status).toBe(403)
})

describe('a database from before the reconcile', () => {
  it('keeps its subscriptions, all of them to be asked about', () => {
    const db = new DatabaseSync(':memory:')
    databases.push(db)
    db.exec('CREATE TABLE user (id TEXT PRIMARY KEY)')
    new Entitlements(db)
    db.exec(`
      ALTER TABLE subscription DROP COLUMN closed;
      ALTER TABLE subscription DROP COLUMN version;
      DELETE FROM server_migrations WHERE id = 4;
      INSERT INTO user VALUES ('u1');
      INSERT INTO subscription (id, user_id, customer_id, status, plan, ended_at, updated_at)
        VALUES ('sub_1', 'u1', 'cus_1', 'ended', 'monthly', '${iso(1)}', '${iso(1)}');
    `)
    const entitlements = new Entitlements(db)
    expect(entitlements.view('u1')).toMatchObject({ endedAt: iso(1), state: 'ended' })
    expect(entitlements.openSubscriptions()).toEqual(['sub_1'])
  })
})
