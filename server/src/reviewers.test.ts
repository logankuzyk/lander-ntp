import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createApp } from './app.js'
import type { BillingConfig, ServerConfig } from './config.js'
import { Entitlements } from './entitlements.js'
import { isReviewer, reviewerKind } from './reviewers.js'
import { FakeStripeGateway } from './stripeGateway.js'

const START = Date.UTC(2027, 0, 1)
const CODE = '482931'
const FREE = 'reviewer@example.com'
const PAID = 'reviewer-paid@example.com'
const OTHER = 'person@example.com'
const origin = 'chrome-extension://ocglhjclnhfbgbccffinhioaangigioa'
const databases: DatabaseSync[] = []
/** Better Auth counts sign-ins by address, over every test. */
let addresses = 0

const both = { reviewerCode: CODE, reviewerEmail: FREE, reviewerPaidEmail: PAID }
const sellingOff: BillingConfig = {
  checkoutTaxMode: 'managed_payments',
  fakeStripe: false,
  prices: { monthly: 'price_made_up_monthly', yearly: 'price_made_up_yearly' },
  sellingEnabled: false,
  stripeMode: 'test',
}

/** Given the database of another, it is that server started again with these settings. */
async function makeServer(settings: Partial<ServerConfig> = both, stored?: DatabaseSync) {
  const db = stored ?? new DatabaseSync(':memory:')
  if (!stored) databases.push(db)
  const time = { now: START }
  const clock = { now: () => new Date(time.now) }
  const mail: { text: string; to: string }[] = []
  const app = await createApp({
    clock,
    config: {
      authSecret: 'a'.repeat(32),
      billing: sellingOff,
      databasePath: ':memory:',
      nodeEnv: 'test',
      port: 3000,
      serverUrl: 'https://lander.example.com',
      trustAnyExtensionOrigin: false,
      trustedExtensionIds: ['ocglhjclnhfbgbccffinhioaangigioa'],
      trustProxyHeader: 'x-test-client-ip',
      ...settings,
    },
    db,
    getClientAddress: (context) => new URL(context.req.url).hostname,
    mailer: {
      send: async (message) => {
        mail.push(message)
      },
    },
    objectStore: {
      delete: async () => undefined,
      get: async () => undefined,
      list: async () => [],
      put: async () => undefined,
    },
    stripe: new FakeStripeGateway(),
  })

  /** Without a code, it is the one in the last email. */
  const signIn = async (email: string, code?: string) => {
    const clientIp = `198.51.100.${(addresses += 1)}`
    const post = (path: string, body: object) =>
      app.request(`/api/auth/${path}`, {
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', origin, 'x-test-client-ip': clientIp },
        method: 'POST',
      })
    const asked = await post('email-otp/send-verification-otp', { email, type: 'sign-in' })
    const otp = code ?? mail.at(-1)?.text.match(/\b\d{6}\b/)?.[0]
    const { headers, status } = await post('sign-in/email-otp', { email, otp })
    const request = (path: string, init: RequestInit = {}) =>
      app.request(path, {
        ...init,
        headers: {
          ...init.headers,
          authorization: `Bearer ${headers.get('set-auth-token')}`,
          'content-type': 'application/json',
          origin,
        },
      })
    const read = async (path: string) =>
      (await (await request(path)).json()) as Record<string, unknown>
    return {
      asked: asked.status,
      buy: async () => {
        const response = await request('/v1/billing/checkout', {
          body: JSON.stringify({ plan: 'yearly' }),
          method: 'POST',
        })
        const { error } = (await response.json()) as { error?: string }
        return `${response.status} ${error ?? 'ok'}`
      },
      devices: () => read('/v1/devices') as Promise<{ devices: unknown[]; pending: boolean }>,
      me: () => read('/v1/me'),
      status,
      tag: async () => (await read('/v1/sync')).tag as string,
    }
  }
  const idOf = (email: string) =>
    (db.prepare('SELECT id FROM user WHERE email = ?').get(email) as { id: string }).id
  const entitlements = new Entitlements(db, clock)
  /** What an account has been given, and how many changes that took. */
  const given = (email: string) => {
    const id = idOf(email)
    return {
      paid: entitlements.capabilities(id).paid,
      preview: entitlements.isPreview(id),
      rev: entitlements.rev(id),
    }
  }
  return { db, entitlements, given, idOf, mail, signIn, time }
}

beforeEach(() => {
  // Better Auth goes by the real one.
  vi.useFakeTimers({ now: START, toFake: ['Date'] })
  for (const method of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation(() => undefined)
  }
})

afterEach(() => {
  for (const db of databases.splice(0)) db.close()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('whose address it is', () => {
  it.each([
    [FREE, 'unpaid'],
    ['Reviewer@Example.COM', 'unpaid'],
    [PAID, 'paid'],
    ['REVIEWER-paid@example.com', 'paid'],
    [OTHER, undefined],
    ['', undefined],
  ])('says of %s: %s', (email, kind) => {
    expect(reviewerKind(both, email)).toBe(kind)
    expect(isReviewer(both, email)).toBe(kind !== undefined)
  })

  it('is nobody without the settings, or without the code', () => {
    for (const email of [FREE, PAID, OTHER, '', 'undefined']) {
      expect(reviewerKind({}, email)).toBeUndefined()
      expect(reviewerKind({ ...both, reviewerCode: undefined }, email)).toBeUndefined()
    }
    const one = { reviewerCode: CODE, reviewerEmail: FREE }
    expect(reviewerKind(one, FREE)).toBe('unpaid')
    expect(reviewerKind(one, PAID)).toBeUndefined()
  })
})

describe('a reviewer signs in', () => {
  it.each([FREE, 'Reviewer@Example.com', PAID, 'Reviewer-PAID@example.com'])(
    'as %s, with the fixed code and no email',
    async (email) => {
      const server = await makeServer()
      expect(await server.signIn(email, CODE)).toMatchObject({ asked: 200, status: 200 })
      expect(server.mail).toEqual([])
    },
  )

  it('and nobody else does with that code', async () => {
    const server = await makeServer()
    const other = await server.signIn(OTHER, CODE)
    expect(other.asked).toBe(200)
    expect(other.status).not.toBe(200)
    expect(server.mail.map(({ to }) => to)).toEqual([OTHER])
  })

  it('without the paid plan, sees the offer and can buy while selling is off', async () => {
    const server = await makeServer()
    const reviewer = await server.signIn(FREE, CODE)
    expect(await reviewer.me()).toMatchObject({
      entitlement: { state: 'none' },
      limit: 3,
      preview: true,
    })
    expect(await reviewer.buy()).toBe('200 ok')
  })

  it('with the paid plan, has Lander Plus already', async () => {
    const server = await makeServer()
    const reviewer = await server.signIn(PAID, CODE)
    expect(await reviewer.me()).toMatchObject({
      entitlement: { plan: 'complimentary', state: 'active' },
      limit: 10,
      preview: true,
    })
    expect(await reviewer.buy()).toBe('409 already_subscribed')
    const { note } = server.db.prepare('SELECT note FROM entitlement_grant').get() as {
      note: string
    }
    expect(note).toMatch(/reviewer/)
    expect(note).not.toContain('@')
  })

  it.each([FREE, PAID])('and %s is given nothing again the next time', async (email) => {
    const server = await makeServer()
    const first = await server.signIn(email, CODE)
    const tag = await first.tag()
    const before = server.given(email)
    const second = await server.signIn(email, CODE)
    expect(await second.tag()).toBe(tag)
    expect(server.given(email)).toEqual(before)
    expect(server.db.prepare('SELECT COUNT(*) AS count FROM entitlement_grant').get()).toEqual({
      count: email === PAID ? 1 : 0,
    })
  })

  it('while anyone else who does is given nothing', async () => {
    const server = await makeServer()
    const other = await server.signIn(OTHER)
    expect(other.status).toBe(200)
    expect(server.given(OTHER)).toEqual({ paid: false, preview: false, rev: 0 })
    expect(await other.buy()).toBe('403 selling_off')
  })

  it.each([
    [FREE, 3],
    [PAID, 10],
  ])('and %s never has to choose a device: the oldest of %i goes', async (email, limit) => {
    const server = await makeServer()
    const first = await server.signIn(email, CODE)
    let last = first
    for (let count = 0; count < limit; count += 1) {
      vi.setSystemTime((server.time.now += 1000))
      last = await server.signIn(email, CODE)
    }
    const { devices, pending } = await last.devices()
    expect(devices).toHaveLength(limit)
    expect(pending).toBe(false)
    expect(await first.me()).toEqual({ error: 'signed_out' })
  })

  it('with the plan given before the devices are counted', async () => {
    const server = await makeServer()
    const first = await server.signIn(PAID, CODE)
    await server.signIn(PAID, CODE)
    await server.signIn(PAID, CODE)
    server.entitlements.revokeComplimentary(server.idOf(PAID))
    const fourth = await server.signIn(PAID, CODE)
    expect((await fourth.devices()).devices).toHaveLength(4)
    expect(await first.me()).toMatchObject({ limit: 10, pending: false })
  })

  it('and lets in a device that waited from before the address was a reviewer', async () => {
    const before = await makeServer({})
    for (let count = 0; count < 3; count += 1) await before.signIn(PAID)
    const waiting = await before.signIn(PAID)
    expect(await waiting.me()).toMatchObject({ pending: true })
    const after = await makeServer(both, before.db)
    await after.signIn(PAID, CODE)
    expect(await waiting.me()).toMatchObject({ pending: false })
  })
})

describe('the server starts again', () => {
  /** Both have signed in, and then it starts with other settings. */
  const restart = async (settings: Partial<ServerConfig>) => {
    const { db, signIn } = await makeServer()
    await signIn(FREE, CODE)
    await signIn(PAID, CODE)
    return makeServer(settings, db)
  }

  it('with the same settings, and leaves everything', async () => {
    const server = await restart(both)
    expect(server.given(FREE)).toEqual({ paid: false, preview: true, rev: 1 })
    expect(server.given(PAID)).toEqual({ paid: true, preview: true, rev: 2 })
  })

  it('with none of the settings, and takes back the marks and the plan', async () => {
    const server = await restart({})
    expect(server.given(FREE)).toEqual({ paid: false, preview: false, rev: 2 })
    expect(server.given(PAID)).toEqual({ paid: false, preview: false, rev: 4 })
    // Once.
    expect(server.entitlements.givenBySetting()).toEqual([])
    await makeServer({}, server.db)
    expect(server.given(PAID).rev).toBe(4)
    expect((await server.signIn(PAID, CODE)).status).not.toBe(200)
  })

  it('without the paid address, and leaves the other', async () => {
    const server = await restart({ ...both, reviewerPaidEmail: undefined })
    expect(server.given(FREE)).toMatchObject({ paid: false, preview: true })
    expect(server.given(PAID)).toMatchObject({ paid: false, preview: false })
  })

  it('with other addresses, and gives them theirs when they sign in', async () => {
    const server = await restart({
      ...both,
      reviewerEmail: 'new@example.com',
      reviewerPaidEmail: 'new-paid@example.com',
    })
    expect(server.given(FREE)).toMatchObject({ paid: false, preview: false })
    expect(server.given(PAID)).toMatchObject({ paid: false, preview: false })
    await server.signIn('new@example.com', CODE)
    await server.signIn('new-paid@example.com', CODE)
    expect(server.given('new@example.com')).toMatchObject({ paid: false, preview: true })
    expect(server.given('new-paid@example.com')).toMatchObject({ paid: true, preview: true })
  })

  it('with the two swapped, and the plan goes over', async () => {
    const server = await restart({ ...both, reviewerEmail: PAID, reviewerPaidEmail: FREE })
    expect(server.given(PAID)).toMatchObject({ paid: false, preview: true })
    await server.signIn(PAID, CODE)
    await server.signIn(FREE, CODE)
    expect(server.given(PAID)).toMatchObject({ paid: false, preview: true })
    expect(server.given(FREE)).toMatchObject({ paid: true, preview: true })
  })

  it('and gives the plan again once the address is back', async () => {
    const without = await restart({})
    const server = await makeServer(both, without.db)
    await server.signIn(PAID, CODE)
    expect(server.given(PAID)).toMatchObject({ paid: true, preview: true })
  })

  it.each(['before', 'after'])(
    'and what the owner gave by hand %s the sign-in stays, at that address and others',
    async (when) => {
      const first = await makeServer({})
      const byHand = () => {
        for (const email of [PAID, OTHER]) {
          first.entitlements.markPreview(first.idOf(email))
          first.entitlements.grantComplimentary(first.idOf(email), 'By the owner')
        }
      }
      await first.signIn(PAID)
      await first.signIn(OTHER)
      if (when === 'before') byHand()
      const reviewed = await makeServer(both, first.db)
      await reviewed.signIn(PAID, CODE)
      if (when === 'after') byHand()

      const server = await makeServer({}, first.db)
      expect(server.given(PAID)).toMatchObject({ paid: true, preview: true })
      expect(server.given(OTHER)).toMatchObject({ paid: true, preview: true })
      expect(server.db.prepare('SELECT DISTINCT note FROM entitlement_grant').all()).toEqual([
        { note: 'By the owner' },
      ])
    },
  )

  it.each([
    ['mark', { paid: false, preview: true }],
    ['plan', { paid: true, preview: false }],
  ])('and takes back only the other when the owner gave the %s', async (what, left) => {
    const first = await makeServer({})
    await first.signIn(PAID)
    const id = first.idOf(PAID)
    if (what === 'mark') first.entitlements.markPreview(id)
    else first.entitlements.grantComplimentary(id)
    const reviewed = await makeServer(both, first.db)
    await reviewed.signIn(PAID, CODE)
    expect(reviewed.given(PAID)).toMatchObject({ paid: true, preview: true })
    expect((await makeServer({}, first.db)).given(PAID)).toMatchObject(left)
  })

  it('and a plan the owner gave after one was taken back stays', async () => {
    const without = await restart({})
    without.entitlements.grantComplimentary(without.idOf(PAID))
    const server = await makeServer({}, without.db)
    expect(server.given(PAID)).toMatchObject({ paid: true, preview: false })
  })
})

it('takes what was given before the settings gave anything as given by hand', () => {
  const db = new DatabaseSync(':memory:')
  databases.push(db)
  db.exec('CREATE TABLE user (id TEXT PRIMARY KEY, email TEXT NOT NULL)')
  new Entitlements(db)
  db.exec(`
    ALTER TABLE entitlement_grant DROP COLUMN by_setting;
    ALTER TABLE account_flag DROP COLUMN by_setting;
    DELETE FROM server_migrations WHERE id = 5;
    INSERT INTO user VALUES ('u1', '${PAID}');
    INSERT INTO entitlement_grant (user_id, kind, created_at)
      VALUES ('u1', 'complimentary', '2026-01-01T00:00:00.000Z');
    INSERT INTO account_flag (user_id, flag) VALUES ('u1', 'preview');
  `)
  const entitlements = new Entitlements(db)
  expect(entitlements.givenBySetting()).toEqual([])
  expect(entitlements.isPreview('u1')).toBe(true)
  expect(entitlements.capabilities('u1').paid).toBe(true)
})
