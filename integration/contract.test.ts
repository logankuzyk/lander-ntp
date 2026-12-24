import { describe, expect, it, vi } from 'vitest'

import { maximumPictureBytes } from '../server/src/images.js'
import { PHOTO_MAX_BYTES } from '../src/billing/shared/plans.js'
import { contentHash } from '../src/sync/edits.js'
import { content } from '../src/sync/shapes/index.js'
import { fakeAccountServer, PHOTO_REFUSALS } from '../src/test/accountServer.js'
import { makeDevice, makeServer, now, pass } from './devices.js'
import { takeErrors } from './logs.js'

// The unit tests and the stories run against a server in memory (src/test/accountServer.ts). It is
// only as good as it is alike: here both are sent the same and must answer the same.

const layout = (name: string, v = 2) => ({ v, widgets: [{ id: name }] })
const seen = (...dismissed: string[]) => ({ dismissed, welcomed: true })
const COLOUR = { colour: '#123456', favouritesOnly: false, kind: 'colour', v: 1 }
const icon = (base64: string) => ({ data: `data:image/webp;base64,${base64}`, v: 1 })
const hash = (value: unknown) => contentHash(content(value))

type Step = [name: string, item: string, body: () => object | Promise<object>]

const STEPS: Step[] = [
  ['an arrival to an empty account', 'layout', () => ({ value: layout('one') })],
  ['the same again', 'layout', () => ({ value: layout('one') })],
  ['an edit', 'layout', () => ({ edit: { id: 'e2' }, value: layout('two') })],
  ['the edit again', 'layout', () => ({ edit: { id: 'e2' }, value: layout('two') })],
  ['an arrival it held', 'layout', () => ({ value: layout('one') })],
  ['the same in a dry run', 'layout', () => ({ dryRun: true, value: layout('one') })],
  ['a new one in a dry run', 'layout', () => ({ dryRun: true, value: layout('three') })],
  ['that one after all', 'layout', () => ({ value: layout('three') })],
  ['an edit that was taken', 'layout', () => ({ edit: { id: 'e2' }, value: layout('two') })],
  [
    'an edit that names what it replaced',
    'layout',
    async () => ({
      edit: { id: 'e4', replaced: [await hash(layout('typed'))] },
      value: layout('4'),
    }),
  ],
  ['an arrival of what it replaced', 'layout', () => ({ value: layout('typed') })],
  [
    'an edit that has arrived since',
    'layout',
    () => ({ edit: { base: 1, id: 'e5' }, value: layout('three') }),
  ],
  [
    'an edit back to what arrived before it',
    'layout',
    () => ({ edit: { base: 4, id: 'e6' }, value: layout('three') }),
  ],
  [
    'an old arrival over something else',
    'layout',
    async () => ({ over: await hash(layout('one')), value: layout('two') }),
  ],
  [
    'an old arrival over what is held',
    'layout',
    async () => ({ over: await hash(layout('three')), value: layout('two') }),
  ],
  ['an older version', 'layout', () => ({ value: layout('two', 1) })],
  ['a newer Layout', 'layout', () => ({ value: layout('new', 3) })],
  ['a Layout over a newer one', 'layout', () => ({ edit: { id: 'e7' }, value: layout('two') })],
  ['another newer Layout', 'layout', () => ({ value: layout('newer', 3) })],
  ['a newer Layout with no Widgets', 'layout', () => ({ value: { v: 3 } })],
  ['settings nobody can read', 'settings', () => ({ value: { v: 1 } })],
  ['onboarding', 'onboarding', () => ({ value: seen('a') })],
  ['onboarding that gained', 'onboarding', () => ({ value: seen('a', 'b') })],
  ['onboarding as it was', 'onboarding', () => ({ value: seen('a') })],
  ['newer onboarding', 'onboarding', () => ({ value: { ...seen('a'), v: 2 } })],
  ['too much', 'layout', () => ({ value: { ...layout('big', 3), padding: 'x'.repeat(9000) } })],
  ['an item it does not keep', 'made-up', () => ({ value: {} })],
  ['a background', 'background', () => ({ value: COLOUR })],
  ['a background with no kind', 'background', () => ({ value: { colour: '#123456' } })],
  ['a newer background', 'background', () => ({ value: { ...COLOUR, v: 2 } })],
  ['favourites', 'favourites', () => ({ edit: { id: 'f1' }, value: { ids: ['a'], v: 1 } })],
  ['fewer', 'favourites', () => ({ edit: { id: 'f2' }, value: { ids: [], v: 1 } })],
  ['the favourites it held', 'favourites', () => ({ value: { ids: ['a'], v: 1 } })],
  ['favourites that are no record', 'favourites', () => ({ value: ['a'] })],
  ['too many favourites', 'favourites', () => ({ value: { ids: ['x'.repeat(8200)], v: 1 } })],
]

const numbered = (count: number) => String(count).padStart(8, '0')
const named = (count: number) => Array.from({ length: count }, (_, one) => numbered(one))

const ICON_STEPS: Step[] = [
  ['an icon in a dry run', 'icon:abcdefgh', () => ({ dryRun: true, value: icon('YQ==') })],
  ['an icon', 'icon:abcdefgh', () => ({ value: icon('YQ==') })],
  ['the icon again', 'icon:abcdefgh', () => ({ value: icon('YQ==') })],
  ['another under its id', 'icon:abcdefgh', () => ({ value: icon('Yg==') })],
  ['an icon that is no image', 'icon:bbbbbbbb', () => ({ value: icon('no base64') })],
  ['a newer icon', 'icon:bbbbbbbb', () => ({ value: { ...icon('YQ=='), v: 2 } })],
  [
    'an icon with too much beside it',
    'icon:bbbbbbbb',
    () => ({ value: { ...icon('YQ=='), more: 'x'.repeat(8200) } }),
  ],
  ['an icon under a name of another shape', 'icon:Abcdefgh', () => ({ value: icon('YQ==') })],
  ['a Layout that names 32 to come', 'layout', () => ({ value: { v: 2, widgets: named(32) } })],
  ...named(32).map((id): Step => [`icon ${id}`, `icon:${id}`, () => ({ value: icon('YQ==') })]),
  ['one icon too many', 'icon:cccccccc', () => ({ value: icon('YQ==') })],
  ['a Layout that names fewer', 'layout', () => ({ value: { v: 2, widgets: named(30) } })],
  ['the icon that has room now', 'icon:cccccccc', () => ({ value: icon('YQ==') })],
]

describe('the server the unit tests have', () => {
  /** Sends both the same, one after another, and gives what the real one answered. */
  const compare = async (steps: Step[]) => {
    const server = await makeServer()
    const device = makeDevice(server)
    await device.signIn()
    device.stop()
    const session = await device.account.session()
    const fake = fakeAccountServer()
    fake.now = now
    const real = (path: string, init?: RequestInit) =>
      device.account.send(session?.token, path, init)
    const faked = (path: string, init?: RequestInit) => fake.fetch(`https://fake.test${path}`, init)
    const both = (path: string, init?: RequestInit) =>
      Promise.all([real(path, init), faked(path, init)])

    const answers: [status: number, body: { error?: string }][] = []
    for (const [name, item, body] of steps) {
      const init = { body: JSON.stringify(await body()), method: 'PUT' }
      const [one, other] = await both(`/v1/sync/${item}`, init)
      const answer = (await one.json()) as { error?: string }
      expect([other.status, await other.json()], name).toEqual([one.status, answer])
      answers.push([one.status, answer])
      // The server takes no more than 60 writes a minute.
      if (answers.length % 50 === 0) pass(2)
    }
    const [one, other] = await both('/v1/sync')
    for (const answer of [one, other]) {
      expect(Date.parse(answer.headers.get('date') ?? '')).not.toBeNaN()
    }
    const { tag, ...said } = (await one.json()) as { icons: string[]; tag: string }
    const { tag: fakedTag, ...fakedSaid } = (await other.json()) as { tag: string }
    expect(fakedSaid).toEqual(said)
    const unchanged = (value: string) => ({ headers: { 'if-none-match': `"${value}"` } })
    expect([
      (await real('/v1/sync', unchanged(tag))).status,
      (await faked('/v1/sync', unchanged(fakedTag))).status,
    ]).toEqual([304, 304])
    for (const name of new Set(steps.map(([, item]) => item))) {
      const [mine, theirs] = await both(`/v1/sync/${name}`)
      expect([theirs.status, await theirs.json()], name).toEqual([mine.status, await mine.json()])
    }
    return { answers, icons: said.icons }
  }

  it('answers as the real one does', async () => {
    const { answers } = await compare(STEPS)
    expect(new Set(answers.map(([status]) => status))).toEqual(new Set([200, 404, 409, 413, 422]))
  })

  it('answers as the real one does about icons', async () => {
    const { answers, icons } = await compare(ICON_STEPS)
    expect(new Set(answers.map(([, { error }]) => error))).toEqual(
      new Set([
        'invalid',
        'other_content',
        'too_large',
        'too_many_icons',
        undefined,
        'unknown_item',
      ]),
    )
    // The first was named by no Layout, and went for the last of the 32 whatever its age. So did one
    // of the two that the Layout let go of.
    expect(icons).toHaveLength(32)
    expect(icons).not.toContain('icon:abcdefgh')
    expect(icons).not.toContain('icon:00000030')
    expect(icons).toContain('icon:cccccccc')
  })
})

describe('the billing contract', () => {
  it('answers checkout and portal as the real server does', async () => {
    const server = await makeServer({ billing: true })
    const device = makeDevice(server)
    await device.signIn()
    device.stop()
    const session = await device.account.session()
    const fake = fakeAccountServer()
    fake.now = now
    // Addresses are fixtures only; no request is sent to Stripe.
    server.stripe.createCheckoutSession = async () => ({
      url: 'https://checkout.stripe.com/session',
    })
    server.stripe.createPortalSession = async () => ({ url: 'https://billing.stripe.com/session' })
    const compare = async (path: string, body: object = {}) => {
      const init = { body: JSON.stringify(body), method: 'POST' }
      const real = await device.account.send(session?.token, path, init)
      const faked = await fake.fetch(`https://fake.test${path}`, init)
      expect([faked.status, await faked.json()]).toEqual([real.status, await real.json()])
      return real.status
    }
    expect(await compare('/v1/billing/checkout', { plan: 'monthly' })).toBe(403)
    server.entitlements.markPreview(server.accountId())
    fake.setBilling({ entitlement: server.entitlements.view(server.accountId()), preview: true })
    expect(await compare('/v1/billing/checkout', { plan: 'other' })).toBe(422)
    expect(await compare('/v1/billing/checkout', { plan: 'monthly' })).toBe(200)
    expect(await compare('/v1/billing/portal')).toBe(404)
    server.entitlements.grantComplimentary(server.accountId())
    fake.setBilling({ entitlement: server.entitlements.view(server.accountId()), preview: true })
    expect(await compare('/v1/billing/checkout', { plan: 'yearly' })).toBe(409)
    expect(await compare('/v1/billing/portal')).toBe(404)
    server.entitlements.record({
      accountId: server.accountId(),
      cancelsAt: null,
      customerId: 'customer_fixture',
      endedAt: null,
      periodEnd: null,
      plan: 'monthly',
      refundedAt: null,
      status: 'active',
      subscriptionId: 'subscription_fixture',
    })
    fake.setBilling({ entitlement: server.entitlements.view(server.accountId()), preview: true })
    expect(await compare('/v1/billing/portal')).toBe(200)
    for (let i = 0; i < 30; i++) await compare('/v1/billing/portal')
  })
})

describe('the contract of own photos', () => {
  type Listed = { photos: { created: string; id: string }[] }

  it('answers as the real one does', async () => {
    const server = await makeServer({ photos: true })
    const device = makeDevice(server)
    await device.signIn()
    device.stop()
    const session = await device.account.session()
    const fake = fakeAccountServer()
    fake.now = now
    const real = (path: string, init?: RequestInit) =>
      device.account.send(session?.token, path, init)
    const faked = (path: string, init?: RequestInit) => fake.fetch(`https://fake.test${path}`, init)
    /** Each server has its own ids and its own moment: only their number and order are alike. */
    const alike = (body: string) =>
      body.replace(/"(created|id)":"[^"]+"/g, (_, name: string) => `"${name}":""`)
    const ids = async () => {
      const lists = [await real('/v1/photos'), await faked('/v1/photos')]
      return Promise.all(
        lists.map(async (list) => ((await list.json()) as Listed).photos.map(({ id }) => id)),
      )
    }
    /** Sends both the same, about the photo at `at` in each one's list, and gives the status. */
    const compare = async (path: string, init: RequestInit = {}, at?: number) => {
      const [mine, theirs] = at === undefined ? [] : await ids()
      const [one, other] = await Promise.all([
        real(path.replace('<id>', mine?.[at!] ?? 'own-none'), init),
        faked(path.replace('<id>', theirs?.[at!] ?? 'own-none'), init),
      ])
      const name = `${init.method ?? 'GET'} ${path}`
      if (one.status === 204) {
        expect(other.status, name).toBe(204)
        return 204
      }
      const type = one.headers.get('content-type')?.split(';')[0] ?? null
      expect(other.headers.get('content-type')?.split(';')[0] ?? null, name).toBe(type)
      if (type?.startsWith('image/')) {
        const sizes = [await one.blob(), await other.blob()].map(({ size }) => size)
        expect([other.status, sizes[1]], name).toEqual([one.status, sizes[0]])
      } else {
        expect([other.status, alike(await other.text())], name).toEqual([
          one.status,
          alike(await one.text()),
        ])
      }
      return one.status
    }
    const upload = (bytes = 3) =>
      compare('/v1/photos', {
        body: new Blob([new Uint8Array(bytes)]),
        headers: { 'content-type': 'application/octet-stream' },
        method: 'PUT',
      })
    const plan = () =>
      fake.setBilling({ entitlement: server.entitlements.view(server.accountId()), preview: false })
    const focus = (value: unknown) => ({ body: JSON.stringify(value), method: 'PUT' })

    expect(await compare('/v1/photos')).toBe(200)
    expect(await upload()).toBe(402)
    server.entitlements.grantComplimentary(server.accountId())
    plan()
    expect(await upload()).toBe(201)
    expect(await upload()).toBe(201)
    expect(await compare('/v1/photos')).toBe(200)
    for (const send of [real, faked]) {
      const etag = (await send('/v1/photos')).headers.get('etag')!
      expect((await send('/v1/photos', { headers: { 'if-none-match': etag } })).status).toBe(304)
      const old = await send('/v1/photos', { headers: { 'if-none-match': '"old"' } })
      expect(old.status).toBe(200)
      expect(etag).toMatch(/^"[^"]+"$/)
    }

    expect(await compare('/v1/photos/<id>', {}, 0)).toBe(200)
    expect(await compare('/v1/photos/<id>/thumbnail', {}, 1)).toBe(200)
    expect(await compare('/v1/photos/<id>/thumbnail')).toBe(404)
    expect(await compare('/v1/photos/<id>/focus', focus({ x: 10, y: 90 }), 0)).toBe(200)
    expect(await compare('/v1/photos/<id>/focus', focus({ x: 101, y: 0 }), 0)).toBe(422)
    expect(await compare('/v1/photos/<id>/focus', focus({ x: '1', y: 0 }), 0)).toBe(422)
    expect(await compare('/v1/photos/<id>/focus', focus({ x: 1, y: 1 }))).toBe(404)
    expect(await compare('/v1/photos')).toBe(200)
    expect(await compare('/v1/photos/<id>', { method: 'DELETE' }, 0)).toBe(204)
    expect(await compare('/v1/photos/<id>', { method: 'DELETE' })).toBe(404)
    expect(await compare('/v1/photos')).toBe(200)

    for (const refusal of [
      'heic',
      'unsupported_format',
      'broken',
      'too_many_pixels',
      'too_heavy',
      'busy',
    ] as const) {
      const { answer } = server.images
      server.images.answer = refusal
      fake.photosRefusedWith = refusal
      expect(await upload()).toBe(PHOTO_REFUSALS[refusal])
      server.images.answer = answer
      fake.photosRefusedWith = undefined
    }
    expect(PHOTO_MAX_BYTES).toBe(maximumPictureBytes)
    expect(await upload(PHOTO_MAX_BYTES + 1)).toBe(413)
    server.blockPhotos()
    fake.photosRefusedWith = 'blocked'
    expect(await upload()).toBe(403)
    // After a Lapse those that are there can still be seen and deleted.
    server.entitlements.revokeComplimentary(server.accountId())
    plan()
    expect(await compare('/v1/photos')).toBe(200)
    expect(await compare('/v1/photos/<id>', { method: 'DELETE' }, 0)).toBe(204)
  })

  it('has the same limit', async () => {
    const server = await makeServer({ photos: true })
    const device = makeDevice(server)
    await device.signIn()
    server.entitlements.grantComplimentary(server.accountId())
    const session = await device.account.session()
    const fake = fakeAccountServer()
    fake.setBilling({ entitlement: server.entitlements.view(server.accountId()), preview: false })
    const init = () => ({ body: new Blob(['a']), method: 'PUT' })
    for (let photo = 0; photo <= 100; photo += 1) {
      const one = await device.account.send(session?.token, '/v1/photos', init())
      const other = await fake.fetch('https://fake.test/v1/photos', init())
      expect(other.status).toBe(one.status)
      expect(one.status).toBe(photo < 100 ? 201 : 409)
      if (photo === 100) expect(await other.json()).toEqual(await one.json())
    }
  })
})

describe('the contract of Google calendars', () => {
  it('answers as the real one does', async () => {
    const server = await makeServer({ google: true })
    const device = makeDevice(server)
    await device.signIn()
    device.stop()
    const session = await device.account.session()
    const fake = fakeAccountServer()
    fake.now = now
    fake.url = 'http://localhost:3000'
    const real = (path: string, init?: RequestInit) =>
      device.account.send(session?.token, path, init)
    const faked = (path: string, init?: RequestInit) => fake.fetch(`https://fake.test${path}`, init)
    const listed = async (send: typeof real) =>
      ((await (await send('/v1/google')).json()) as { connections: { id: string }[] }).connections
    /** Each has its own ids, tokens and moment: only their form is alike. */
    const alike = (body: string) =>
      body
        .replace(
          /"(accessToken|calendarKey|connected|created|expiresAt|id)":"[^"]+"/g,
          (_, name: string) => `"${name}":""`,
        )
        .replace(/link=[\w-]+/, 'link=')
    const compare = async (path: string, init: RequestInit = {}, at?: number) => {
      const ids = [real, faked].map(async (send) =>
        at === undefined ? 'none' : (await listed(send))[at]!.id,
      )
      const [mine, theirs] = await Promise.all(ids)
      const [one, other] = await Promise.all([
        real(path.replace('<id>', mine!), init),
        faked(path.replace('<id>', theirs!), init),
      ])
      expect([other.status, alike(await other.text())], `${init.method ?? 'GET'} ${path}`).toEqual([
        one.status,
        alike(await one.text()),
      ])
      return one.status
    }
    const post = (body: object = {}) => ({ body: JSON.stringify(body), method: 'POST' })
    const plan = () =>
      fake.setBilling({ entitlement: server.entitlements.view(server.accountId()), preview: false })
    const connect = async (account: string) => {
      const { url } = (await (await real('/v1/google/connect', post())).json()) as { url: string }
      expect(await server.connectGoogle(url, account)).toBe(200)
      fake.addConnection(account)
    }

    expect(await compare('/v1/google')).toBe(200)
    expect(await compare('/v1/google/connect', post())).toBe(402)
    expect(await compare('/v1/google/<id>/token', post())).toBe(402)
    server.entitlements.grantComplimentary(server.accountId())
    plan()
    expect(await compare('/v1/google/connect', post())).toBe(200)
    await connect('home@example.com')
    await connect('work@example.com')
    expect(await compare('/v1/google')).toBe(200)
    expect(await compare('/v1/google/<id>/token', post(), 0)).toBe(200)
    expect(await compare('/v1/google/<id>/token', post({ fresh: true }), 1)).toBe(200)
    expect(await compare('/v1/google/<id>/token', post())).toBe(404)
    // The person ends it at Google.
    vi.spyOn(server.google, 'refresh').mockResolvedValueOnce('refused')
    fake.connections[0]!.needsReconnect = true
    pass(1)
    expect(await compare('/v1/google/<id>/token', post({ fresh: true }), 0)).toBe(409)
    expect(await compare('/v1/google')).toBe(200)
    await connect('home@example.com')
    expect(await compare('/v1/google')).toBe(200)
    expect(await compare('/v1/google/<id>', { method: 'DELETE' }, 1)).toBe(204)
    expect(await compare('/v1/google/<id>', { method: 'DELETE' })).toBe(404)
    server.google.isDown = true
    fake.googleAvailable = false
    pass(1)
    expect(await compare('/v1/google/<id>/token', post({ fresh: true }), 0)).toBe(503)
    expect(takeErrors()).toEqual(['Google gave no access token'])
    server.google.isDown = false
    fake.googleAvailable = true

    // After a Lapse they are kept, and can be ended.
    server.entitlements.revokeComplimentary(server.accountId())
    plan()
    expect(await compare('/v1/google/connect', post())).toBe(409)
    expect(await compare('/v1/google/<id>/token', post(), 0)).toBe(409)
    expect(await compare('/v1/google')).toBe(200)
    expect(await compare('/v1/google/<id>', { method: 'DELETE' }, 0)).toBe(204)
  })

  it('is alike without Google set up', async () => {
    const server = await makeServer()
    const device = makeDevice(server)
    await device.signIn()
    server.entitlements.grantComplimentary(server.accountId())
    const session = await device.account.session()
    const fake = fakeAccountServer()
    fake.googleAvailable = false
    fake.setBilling({ entitlement: server.entitlements.view(server.accountId()), preview: false })
    const init = { body: '{}', method: 'POST' }
    const one = await device.account.send(session?.token, '/v1/google/connect', init)
    const other = await fake.fetch('https://fake.test/v1/google/connect', init)
    expect([other.status, await other.json()]).toEqual([one.status, await one.json()])
    expect(one.status).toBe(503)
  })
})
