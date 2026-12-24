import { serve } from '@hono/node-server'
import { getConnInfo } from '@hono/node-server/conninfo'
import { once } from 'node:events'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SYNC_LAYOUT } from '@/sync/shapes/fixtures.js'

import { createApp } from './app.js'

// The extension's requests as src/account/account.ts and src/sync/client.ts send them, over a real
// connection: `app.request()` hides what the HTTP server does to a request with no body.
const email = 'person@example.com'
let address: string
let clients = 0
let db: DatabaseSync
let mail: string[]
let server: Server

beforeEach(async () => {
  clients += 1
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
  db = new DatabaseSync(':memory:')
  mail = []
  const app = await createApp({
    clock: { now: () => new Date() },
    config: {
      authSecret: 'a'.repeat(32),
      databasePath: ':memory:',
      nodeEnv: 'test',
      port: 0,
      serverUrl: 'https://lander.logankuzyk.com',
      trustAnyExtensionOrigin: false,
      trustedExtensionIds: ['ocglhjclnhfbgbccffinhioaangigioa'],
      trustProxyHeader: 'cf-connecting-ip',
    },
    db,
    getClientAddress: (context) => getConnInfo(context).remote.address,
    mailer: {
      send: async ({ text }) => {
        mail.push(text)
      },
    },
    objectStore: {
      delete: async () => undefined,
      get: async () => undefined,
      list: async () => [],
      put: async () => undefined,
    },
  })
  server = serve({ fetch: app.fetch, port: 0 }) as Server
  await once(server, 'listening')
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterEach(async () => {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  db.close()
  vi.restoreAllMocks()
})

// Only `authorization`, and `content-type` when there is a body. The browser adds the origin, and
// Cloudflare the client address.
function send(origin: string, path: string, init: RequestInit = {}, token?: string) {
  const headers = new Headers({ 'cf-connecting-ip': `203.0.113.${clients}`, origin })
  if (init.body) headers.set('content-type', 'application/json')
  if (token) headers.set('authorization', `Bearer ${token}`)
  return fetch(address + path, { ...init, credentials: 'omit', headers })
}

async function signIn(origin: string): Promise<string> {
  const sent = await send(origin, '/api/auth/email-otp/send-verification-otp', {
    body: JSON.stringify({ email, type: 'sign-in' }),
    method: 'POST',
  })
  expect(sent.status).toBe(200)
  expect(await sent.json()).toEqual({ success: true })
  const response = await send(origin, '/api/auth/sign-in/email-otp', {
    body: JSON.stringify({ email, otp: mail.at(-1)?.match(/\b\d{6}\b/)?.[0] }),
    method: 'POST',
  })
  expect(response.status).toBe(200)
  const { token, user } = (await response.json()) as { token: string; user: { email: string } }
  expect(user.email).toBe(email)
  return token
}

describe.each([
  ['Chrome', 'chrome-extension://ocglhjclnhfbgbccffinhioaangigioa'],
  ['Firefox', 'moz-extension://0b5e1e6a-3f0c-4c1e-9d55-6d3a1f1f9a10'],
])('a listening server, called from %s', (_browser, origin) => {
  it('signs out with a request that has no body and no content type', async () => {
    const token = await signIn(origin)
    expect((await send(origin, '/v1/me', {}, token)).status).toBe(200)

    const signedOut = await send(origin, '/api/auth/sign-out', { method: 'POST' }, token)

    expect(signedOut.status).toBe(200)
    expect((await send(origin, '/v1/me', {}, token)).status).toBe(401)
    expect(db.prepare('SELECT id FROM session').all()).toEqual([])
    // The extension retries an old token after a later sign-in.
    expect((await send(origin, '/api/auth/sign-out', { method: 'POST' }, token)).status).toBe(200)
  })

  it('answers every other request the extension makes', async () => {
    const token = await signIn(origin)
    const other = await signIn(origin)

    const me = (await (await send(origin, '/v1/me', {}, token)).json()) as { deviceId: string }
    expect(me).toMatchObject({ email, pending: false })

    const items = {
      layout: SYNC_LAYOUT,
      onboarding: { dismissed: [], v: 1, welcomed: true },
      settings: {
        clock: { enabled: true, hour12: false, showDate: false, showSeconds: false },
        dim: true,
        font: 'system',
        photos: { frequency: 'every-visit', mode: 'cycle', pinnedId: null, tags: [] },
        v: 1,
        weather: {
          enabled: false,
          fields: ['highLow', 'location', 'sun', 'condition', 'feelsLike'].map((id) => ({
            id,
            shown: id === 'highLow',
          })),
          followDevice: false,
          place: null,
          unit: 'celsius',
        },
      },
    }
    for (const [item, value] of Object.entries(items)) {
      const body = JSON.stringify({ value })
      const saved = await send(origin, `/v1/sync/${item}`, { body, method: 'PUT' }, token)
      expect(saved.status).toBe(200)
    }
    const snapshot = await send(origin, '/v1/sync', {}, other)
    expect(await snapshot.json()).toMatchObject({
      items: Object.fromEntries(Object.entries(items).map(([item, value]) => [item, { value }])),
      rev: 3,
    })

    const listed = await send(origin, '/v1/devices', {}, other)
    expect(((await listed.json()) as { devices: unknown[] }).devices).toHaveLength(2)
    const path = `/v1/devices/${encodeURIComponent(me.deviceId)}`
    expect((await send(origin, path, { method: 'DELETE' }, other)).status).toBe(204)
    expect((await send(origin, '/v1/me', {}, token)).status).toBe(401)

    expect((await send(origin, '/v1/account', { method: 'DELETE' }, other)).status).toBe(204)
    expect(db.prepare('SELECT id FROM user').all()).toEqual([])
  })
})
