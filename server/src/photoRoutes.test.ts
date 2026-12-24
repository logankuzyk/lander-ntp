import { serve } from '@hono/node-server'
import { once } from 'node:events'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createApp } from './app.js'
import { Entitlements } from './entitlements.js'
import { FakeImageProcessor, type ImageRefusal, maximumPictureBytes } from './images.js'
import type { ObjectStore } from './objectStore.js'
import { type OwnPhoto, Photos } from './photos.js'

const origin = 'chrome-extension://ocglhjclnhfbgbccffinhioaangigioa'
const missing = 'own-00000000-0000-4000-8000-000000000000'
const picture = new Uint8Array([1, 2, 3])
const databases: DatabaseSync[] = []
const servers: Server[] = []
/** Better Auth counts sign-ins by address, over every test. */
let addresses = 0

async function makeServer({ isOn = true, totalBytes = 1_000_000 } = {}) {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  databases.push(db)
  const time = { now: new Date('2027-01-01T00:00:00.000Z') }
  const clock = { now: () => time.now }
  const mail: string[] = []
  const images = new FakeImageProcessor()
  images.answer = {
    height: 4,
    photo: new Uint8Array([10, 11]),
    thumbnail: new Uint8Array([20]),
    width: 3,
  }
  const objects = new Map<string, Uint8Array>()
  const store: ObjectStore = {
    delete: async (key) => void objects.delete(key),
    get: async (key) => objects.get(key),
    list: async () => [...objects.keys()].map((key) => ({ key })),
    put: async (key, value) => void objects.set(key, value),
  }
  const app = await createApp({
    clock,
    config: {
      authSecret: 'a'.repeat(32),
      databasePath: ':memory:',
      nodeEnv: 'test',
      photos: { directory: 'none', totalBytes },
      port: 3000,
      serverUrl: 'https://lander.example.com',
      trustAnyExtensionOrigin: false,
      trustedExtensionIds: ['ocglhjclnhfbgbccffinhioaangigioa'],
      trustProxyHeader: 'x-test-client-ip',
    },
    db,
    getClientAddress: () => undefined,
    mailer: { send: async ({ text }) => void mail.push(text) },
    objectStore: store,
    ...(isOn ? { photos: { images, store } } : {}),
  })
  const entitlements = new Entitlements(db, clock)

  /** An account with a device, which pays unless told otherwise. */
  const signIn = async (email = 'person@example.com', { isPaid = true } = {}) => {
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
    if (isPaid) entitlements.grantComplimentary(id)
    const send = async (method: string, path = '', init: RequestInit = {}) =>
      app.request(`/v1/photos${path}`, {
        ...init,
        headers: { authorization: `Bearer ${token}`, ...init.headers },
        method,
      })
    const upload = (body: BodyInit = picture) =>
      send('PUT', '', { body, duplex: 'half' } as RequestInit)
    const add = async () => {
      const response = await upload()
      expect(response.status).toBe(201)
      return (await response.json()) as OwnPhoto
    }
    const list = async () => (await (await send('GET')).json()) as object
    return { add, id, list, send, token, upload }
  }
  return { app, db, entitlements, images, objects, signIn, store, time }
}

const said = async (response: Response) => [response.status, await response.json()]

/** A body of any length that is never in memory as a whole, and how much of it was read. */
function makeStream(bytes: number) {
  const read = { bytes: 0, isCancelled: false }
  const chunk = new Uint8Array(1024 * 1024)
  const body = new ReadableStream<Uint8Array>({
    cancel: () => {
      read.isCancelled = true
    },
    pull: (controller) => {
      if (read.bytes >= bytes) return controller.close()
      read.bytes += chunk.length
      controller.enqueue(chunk)
    },
  })
  return { body, read }
}

beforeEach(() => {
  for (const method of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation(() => undefined)
  }
})

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
  for (const db of databases.splice(0)) if (db.isOpen) db.close()
  vi.restoreAllMocks()
})

describe('own photos over the API', () => {
  it('takes one, lists it, gives both files as they are stored, moves it and deletes it', async () => {
    const { images, objects, signIn } = await makeServer()
    const convert = vi.spyOn(images, 'convert')
    const { add, list, send } = await signIn()
    const photo = await add()
    expect(photo).toEqual({
      bytes: 3,
      created: '2027-01-01T00:00:00.000Z',
      focus: { x: 50, y: 50 },
      height: 4,
      id: expect.stringMatching(/^own-/),
      width: 3,
    })
    expect([...convert.mock.calls[0]![0]]).toEqual([1, 2, 3])
    expect(await list()).toEqual({ limit: 100, photos: [photo] })

    for (const [path, bytes] of [
      ['', [10, 11]],
      ['/thumbnail', [20]],
    ] as const) {
      const response = await send('GET', `/${photo.id}${path}`)
      expect(response.status).toBe(200)
      expect([...new Uint8Array(await response.arrayBuffer())]).toEqual(bytes)
      expect(response.headers.get('content-type')).toBe('image/webp')
      expect(response.headers.get('x-content-type-options')).toBe('nosniff')
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(response.headers.get('access-control-allow-origin')).toBe('*')
    }

    const focus = { x: 12.5, y: 100 }
    const moved = await send('PUT', `/${photo.id}/focus`, { body: JSON.stringify(focus) })
    expect(await said(moved)).toEqual([200, { focus }])
    expect(await list()).toMatchObject({ photos: [{ focus }] })

    expect((await send('DELETE', `/${photo.id}`)).status).toBe(204)
    expect(objects.size).toBe(0)
    expect(await list()).toMatchObject({ photos: [] })
  })

  it('answers 304 to a list that has not changed', async () => {
    const { signIn } = await makeServer()
    const { add, send } = await signIn()
    const first = await send('GET')
    const headers = { 'if-none-match': first.headers.get('etag')! }
    expect(first.headers.get('cache-control')).toBe('no-store')
    expect((await send('GET', '', { headers })).status).toBe(304)
    await add()
    expect((await send('GET', '', { headers })).status).toBe(200)
  })

  it('answers nobody who is not signed in, and reads none of their picture', async () => {
    const { app } = await makeServer()
    const { body, read } = makeStream(maximumPictureBytes)
    const init = { body, duplex: 'half', method: 'PUT' } as RequestInit
    expect(await said(await app.request('/v1/photos', init))).toEqual([
      401,
      { error: 'signed_out' },
    ])
    expect(read.bytes).toBeLessThanOrEqual(1024 * 1024)
    expect((await app.request(`/v1/photos/${missing}`)).status).toBe(401)
  })

  it('has another account’s photo look as if there were none', async () => {
    const { signIn } = await makeServer()
    const { add, list } = await signIn()
    const other = await signIn('other@example.com')
    const photo = await add()
    const focus = JSON.stringify({ x: 1, y: 1 })
    for (const id of [photo.id, missing]) {
      for (const [method, path, init] of [
        ['GET', `/${id}`, {}],
        ['GET', `/${id}/thumbnail`, {}],
        ['PUT', `/${id}/focus`, { body: focus }],
        ['DELETE', `/${id}`, {}],
      ] as const) {
        expect(await said(await other.send(method, path, init))).toEqual([
          404,
          { error: 'not_found' },
        ])
      }
    }
    expect(await list()).toEqual({ limit: 100, photos: [photo] })
  })

  it.each([
    'nothing',
    '{"x":1}',
    '{"x":"1","y":1}',
    '{"x":null,"y":1}',
    '{"x":101,"y":1}',
    '[]',
    'null',
  ])('refuses a place in the photo of %s', async (body) => {
    const { signIn } = await makeServer()
    const { add, send } = await signIn()
    const { id } = await add()
    expect(await said(await send('PUT', `/${id}/focus`, { body }))).toEqual([
      422,
      { error: 'invalid' },
    ])
  })
})

it('gives a photo the name its device gave the upload, on every device, and no other', async () => {
  const { signIn } = await makeServer()
  const { list, send } = await signIn()
  const init = { body: picture, duplex: 'half' } as RequestInit
  for (const [query, upload] of [
    ['?upload=made-up_1', 'made-up_1'],
    ['', undefined],
    [`?upload=${'x'.repeat(65)}`, undefined],
    ['?upload=%3Cb%3E', undefined],
  ]) {
    const response = await send('PUT', query, init)
    expect(response.status).toBe(201)
    expect(((await response.json()) as OwnPhoto).upload).toBe(upload)
  }
  const { photos } = (await list()) as { photos: OwnPhoto[] }
  expect(photos.map(({ upload }) => upload)).toEqual(['made-up_1', undefined, undefined, undefined])
})

describe('an upload that is refused', () => {
  const bigStream = () => makeStream(1024 * 1024 * 1024)

  it('reads no picture of an account that does not pay, is blocked, or has 100', async () => {
    const { db, entitlements, signIn } = await makeServer()
    const { id, upload } = await signIn('person@example.com', { isPaid: false })
    const refused = async () => {
      const { body, read } = bigStream()
      const answer = await said(await upload(body))
      // What a stream has ready before anyone asks for it.
      expect(read.bytes).toBeLessThanOrEqual(1024 * 1024)
      return answer
    }
    expect(await refused()).toEqual([402, { error: 'not_paid' }])
    entitlements.grantComplimentary(id)
    const photos = new Photos({ db, entitlements })
    photos.block(id)
    expect(await refused()).toEqual([403, { error: 'blocked' }])
    photos.unblock(id)
    const insert = db.prepare(
      `INSERT INTO own_photo (id, user_id, bytes, width, height, created_at)
       VALUES (?, ?, 1, 1, 1, '2026-01-01')`,
    )
    for (let index = 0; index < 100; index += 1) insert.run(`own-${index}`, id)
    expect(await refused()).toEqual([409, { error: 'too_many_photos' }])
  })

  it('says when there is no room left, and when own photos are off', async () => {
    const full = await (await makeServer({ totalBytes: 0 })).signIn()
    expect(await said(await full.upload())).toEqual([507, { error: 'storage_full' }])
    const off = await (await makeServer({ isOn: false })).signIn()
    expect(await said(await off.upload())).toEqual([503, { error: 'photos_unavailable' }])
    expect(await off.list()).toEqual({ limit: 100, photos: [] })
  })

  it.each<[ImageRefusal, number]>([
    ['broken', 422],
    ['busy', 503],
    ['heic', 415],
    ['too_heavy', 422],
    ['too_large', 413],
    ['too_many_pixels', 422],
    ['unsupported_format', 415],
  ])('passes on that the picture is %s', async (error, status) => {
    const { images, signIn } = await makeServer()
    images.answer = error
    const { upload } = await signIn()
    expect(await said(await upload())).toEqual([status, { error }])
  })

  it('takes 25 MB and not a byte more, by its length and by what comes', async () => {
    const { images, signIn } = await makeServer()
    const convert = vi.spyOn(images, 'convert')
    const { send, upload } = await signIn()
    const { body, read } = bigStream()
    expect(await said(await upload(body))).toEqual([413, { error: 'too_large' }])
    expect(read.bytes).toBeLessThanOrEqual(maximumPictureBytes + 2 * 1024 * 1024)
    expect(read.isCancelled).toBe(true)
    const honest = makeStream(maximumPictureBytes)
    const init = {
      body: honest.body,
      duplex: 'half',
      headers: { 'content-length': String(maximumPictureBytes + 1) },
    } as RequestInit
    expect(await said(await send('PUT', '', init))).toEqual([413, { error: 'too_large' }])
    expect(honest.read.bytes).toBeLessThanOrEqual(1024 * 1024)
    expect(convert).not.toHaveBeenCalled()
    expect((await upload(new Uint8Array(maximumPictureBytes))).status).toBe(201)
  })

  it('leaves the other routes at 16 KiB', async () => {
    const { signIn } = await makeServer()
    const { send } = await signIn()
    const body = 'x'.repeat(16 * 1024 + 1)
    const headers = { 'content-length': String(body.length) }
    expect((await send('PUT', `/${missing}/focus`, { body, headers })).status).toBe(413)
    expect((await send('PUT', '/', { body, headers })).status).toBe(413)
  })
})

describe('many uploads', () => {
  /** Has every conversion wait until it is let go. */
  const hold = (images: FakeImageProcessor) => {
    let release = () => undefined as void
    const released = new Promise<void>((resolve) => {
      release = resolve
    })
    const convert = vi.spyOn(images, 'convert').mockImplementation(async () => {
      await released
      return images.answer
    })
    return { convert, release }
  }

  it('takes one of an account and three in all at once, and then has places again', async () => {
    const { images, signIn } = await makeServer()
    const people = []
    for (const name of ['a', 'b', 'c', 'd']) people.push(await signIn(`${name}@example.com`))
    const { convert, release } = hold(images)
    const first = people[0]!.upload()
    await vi.waitFor(() => expect(convert).toHaveBeenCalledTimes(1))
    expect(await said(await people[0]!.upload())).toEqual([503, { error: 'busy' }])
    const others = [people[1]!.upload(), people[2]!.upload()]
    await vi.waitFor(() => expect(convert).toHaveBeenCalledTimes(3))
    expect(await said(await people[3]!.upload())).toEqual([503, { error: 'busy' }])
    release()
    for (const response of await Promise.all([first, ...others])) expect(response.status).toBe(201)
    expect((await people[3]!.upload()).status).toBe(201)
    expect((await people[0]!.upload()).status).toBe(201)
  })

  it('gives the place back when the picture stops coming', async () => {
    const { signIn } = await makeServer()
    const { upload } = await signIn()
    const broken = new ReadableStream({
      pull: (controller) => controller.error(new Error('gone')),
    })
    expect((await upload(broken)).status).toBe(500)
    expect((await upload()).status).toBe(201)
  })

  it('takes 200 in an hour of an account, those that are refused for their picture too', async () => {
    const { images, signIn, time } = await makeServer()
    images.answer = 'broken'
    const { upload } = await signIn()
    for (let index = 0; index < 200; index += 1) expect((await upload()).status).toBe(422)
    expect(await said(await upload())).toEqual([429, { error: 'rate_limited' }])
    expect((await (await signIn('other@example.com')).upload()).status).toBe(422)
    time.now = new Date(time.now.getTime() + 60 * 60 * 1000)
    expect((await upload()).status).toBe(422)
  })

  it('opens 3,000 files in an hour of an account', async () => {
    const { signIn } = await makeServer()
    const { add, send } = await signIn()
    const { id } = await add()
    for (let index = 0; index < 3000; index += 1) await send('GET', `/${id}/thumbnail`)
    expect(await said(await send('GET', `/${id}`))).toEqual([429, { error: 'rate_limited' }])
  }, 30_000)
})

it('says why over a real connection, with the picture still on its way', async () => {
  const { app, signIn } = await makeServer()
  const { token } = await signIn('person@example.com', { isPaid: false })
  const paid = await signIn('paid@example.com')
  const server = serve({ fetch: app.fetch, port: 0 }) as Server
  servers.push(server)
  await once(server, 'listening')
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/photos`
  const upload = (bearer: string | null, bytes: number) =>
    fetch(url, {
      body: new Uint8Array(bytes),
      headers: { authorization: `Bearer ${bearer}` },
      method: 'PUT',
    })
  expect(await said(await upload(token, maximumPictureBytes))).toEqual([402, { error: 'not_paid' }])
  expect(await said(await upload(paid.token, maximumPictureBytes + 1))).toEqual([
    413,
    { error: 'too_large' },
  ])
  expect((await upload(paid.token, maximumPictureBytes)).status).toBe(201)
})
