import { once } from 'node:events'
import type { Server as HttpServer } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createApp } from '../server/src/app.js'
import type { ServerConfig } from '../server/src/config.js'
import type { ObjectStore } from '../server/src/objectStore.js'
import { AccountClient } from '../src/account/account.js'
import { exampleLayout } from '../src/layout/fixtures.js'
import type { StoredLayout } from '../src/layout/slots/types.js'
import { DEFAULT_SETTINGS } from '../src/settings/schema.js'
import { SyncClient } from '../src/sync/client.js'
import { SYNC_LAYOUT } from '../src/sync/shapes/fixtures.js'
import { FakeArea, fakeStorage } from './fakeStorage.js'

// Two browsers with the extension's own account and sync clients, each over a storage of its own,
// against the server's own app, listening on a port as it does when deployed: what a request looks
// like by the time the app has it is part of what is tested.

const EMAIL = 'person@example.com'
const extensionOrigin = 'chrome-extension://ocglhjclnhfbgbccffinhioaangigioa'
const databases: DatabaseSync[] = []
const listeners: HttpServer[] = []
const devices: { stop: () => void }[] = []
/** How far the devices' clocks are ahead: a tab reads at most every 30 seconds. */
let ahead = 0
/** The server counts sign-ins by address, over every test. */
let addresses = 0

const layoutValue = (type: 'clock' | 'weather' = 'clock'): StoredLayout => {
  const layout = exampleLayout()
  return { ...layout, widgets: layout.widgets.filter((widget) => widget.type === type) }
}
const DIM_OFF = { ...DEFAULT_SETTINGS, dim: false }

type Request = { method: string; path: string }

// The server's own dependency, which this folder has none of.
const { serve } = createRequire(new URL('../server/package.json', import.meta.url))(
  '@hono/node-server',
) as {
  serve: (options: { fetch: unknown; hostname: string; port: number }) => HttpServer
}

async function makeServer(options: { reviewer?: boolean } = {}) {
  const db = new DatabaseSync(':memory:')
  databases.push(db)
  const mail: string[] = []
  const config: ServerConfig = {
    authSecret: 'a'.repeat(32),
    databasePath: ':memory:',
    nodeEnv: 'test',
    port: 3000,
    serverUrl: 'http://localhost:3000',
    trustAnyExtensionOrigin: false,
    trustedExtensionIds: ['ocglhjclnhfbgbccffinhioaangigioa'],
    trustProxyHeader: 'x-test-client-ip',
    ...(options.reviewer ? { reviewerCode: '246810', reviewerEmail: 'reviewer@example.com' } : {}),
  }
  const objectStore: ObjectStore = {
    delete: async () => undefined,
    get: async () => undefined,
    list: async () => [],
    put: async () => undefined,
  }
  const app = await createApp({
    clock: { now: () => new Date() },
    config,
    db,
    getClientAddress: () => '127.0.0.1',
    mailer: {
      send: async (message) => {
        mail.push(message.text)
      },
    },
    objectStore,
  })
  const listener = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 })
  listeners.push(listener)
  if (!listener.listening) await once(listener, 'listening')
  const url = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`
  return { isUp: true, mail, requests: [] as Request[], url }
}

type Server = Awaited<ReturnType<typeof makeServer>>

/** A browser with a new tab open. `browserSync` is shared by browsers signed in to one browser sync. */
function makeDevice(server: Server, browserSync?: FakeArea) {
  const storage = fakeStorage(browserSync)
  addresses += 1
  const clientIp = `192.0.2.${addresses}`
  const requests: Request[] = []
  const send = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const request = { method: init.method ?? 'GET', path: new URL(String(input)).pathname }
    requests.push(request)
    if (!server.isUp) throw new TypeError('Failed to fetch')
    server.requests.push(request)
    const headers = new Headers(init.headers)
    headers.set('origin', extensionOrigin)
    headers.set('x-test-client-ip', clientIp)
    return fetch(`${server.url}${request.path}`, { ...init, headers })
  }
  const account = new AccountClient({ fetch: send, storage })
  let wake = () => {}
  let lockTail: Promise<unknown> = Promise.resolve()
  const sync = new SyncClient({
    account,
    lock: (run) => {
      const mine = lockTail.then(run)
      lockTail = mine.catch(() => {})
      return mine
    },
    now: () => Date.now() + ahead,
    storage,
    wake: (callback) => {
      wake = callback
      return () => {
        wake = () => {}
      }
    },
  })
  const device = {
    account,
    /** The page as this browser has it stored. */
    page: async () => {
      const items = { layout: null, onboarding: null, settings: null } as Record<string, unknown>
      for (const name of Object.keys(items)) items[name] = await storage.getItem(`sync:${name}`)
      return Object.fromEntries(Object.entries(items).filter(([, value]) => value !== null))
    },
    requests,
    save: async (items: Record<string, unknown>) => {
      for (const [name, value] of Object.entries(items)) {
        await storage.setItem(`sync:${name}`, value)
      }
    },
    signIn: async (email = EMAIL) => {
      expect(await account.sendCode(email)).toMatchObject({ ok: true })
      const code =
        email === 'reviewer@example.com' ? '246810' : server.mail.at(-1)?.match(/\b\d{6}\b/)?.[0]
      expect(await account.verify(email, code!)).toMatchObject({ ok: true })
      await quiet(server)
    },
    stop: sync.start(),
    storage,
    sync,
    /** Comes back into view, a minute later. */
    view: async () => {
      ahead += 60_000
      wake()
      await quiet(server)
    },
  }
  devices.push(device)
  return device
}

/** Waits until no request has been made for a while, so that what is not sent can be told. */
async function quiet(server: Server) {
  let seen = -1
  while (seen !== server.requests.length) {
    seen = server.requests.length
    await new Promise((resolve) => setTimeout(resolve, 30))
  }
}

/** The account's items, as another browser would read them. */
async function accountItems(device: ReturnType<typeof makeDevice>) {
  const session = await device.account.session()
  const response = await device.account.send(session?.token, '/v1/sync')
  const { items } = (await response.json()) as { items: Record<string, { value: unknown }> }
  return Object.fromEntries(Object.entries(items).map(([name, { value }]) => [name, value]))
}

const puts = ({ requests }: { requests: Request[] }) =>
  requests.filter(({ method }) => method === 'PUT').map(({ path }) => path)

beforeEach(() => {
  ahead = 0
  // The server writes a line for each request.
  vi.spyOn(console, 'info').mockImplementation(() => {})
})

afterEach(async () => {
  for (const device of devices.splice(0)) device.stop()
  for (const listener of listeners.splice(0)) {
    listener.closeAllConnections()
    listener.close()
    await once(listener, 'close')
  }
  for (const db of databases.splice(0)) db.close()
  vi.restoreAllMocks()
})

describe('two devices with one account', () => {
  it('shows an edit made on either one on the other, with everything unknown in it', async () => {
    const server = await makeServer()
    const first = makeDevice(server)
    const second = makeDevice(server)
    await first.save({ layout: SYNC_LAYOUT })
    await first.signIn()
    await second.signIn()
    expect(await second.page()).toMatchObject({ layout: SYNC_LAYOUT })

    const later = { ...SYNC_LAYOUT, widgets: SYNC_LAYOUT.widgets.slice(0, 2) }
    await second.save({ layout: later })
    await quiet(server)
    await first.view()
    expect((await first.page()).layout).toEqual(later)

    const settings = { ...DIM_OFF, future: { kept: true } }
    await first.save({ settings })
    await quiet(server)
    await second.view()
    expect(await second.page()).toEqual({ layout: later, settings })

    // Nothing pulled was sent back.
    expect(puts(first)).toEqual(['/v1/sync/layout', '/v1/sync/settings'])
    expect(puts(second)).toEqual(['/v1/sync/layout'])
  })

  it('keeps every onboarding id that either has seen, edited on both at once', async () => {
    const server = await makeServer()
    const first = makeDevice(server)
    const second = makeDevice(server)
    await first.signIn()
    await second.signIn()
    await first.save({ onboarding: { dismissed: ['a'], welcomed: true } })
    await second.save({ onboarding: { dismissed: ['b'], welcomed: false } })
    await quiet(server)
    await first.view()
    await second.view()
    await first.view()

    for (const device of [first, second]) {
      const { onboarding } = (await device.page()) as {
        onboarding: { dismissed: string[]; welcomed: boolean }
      }
      expect([...onboarding.dismissed].sort()).toEqual(['a', 'b'])
      expect(onboarding.welcomed).toBe(true)
    }
    const settledAt = server.requests.length
    await first.view()
    await second.view()
    expect(server.requests.slice(settledAt).filter(({ method }) => method === 'PUT')).toEqual([])
  })

  it('does not trade writes when both are on one browser sync too', async () => {
    const server = await makeServer()
    const browserSync = new FakeArea()
    const first = makeDevice(server, browserSync)
    const second = makeDevice(server, browserSync)
    await first.signIn()
    await second.signIn()

    await first.save({ layout: layoutValue() })
    await first.save({ layout: layoutValue('weather') })
    await quiet(server)
    const settledAt = server.requests.length
    for (const device of [first, second, first, second]) await device.view()

    expect(server.requests.slice(settledAt).filter(({ method }) => method === 'PUT')).toEqual([])
    expect(await accountItems(first)).toEqual({ layout: layoutValue('weather') })
    expect(await second.page()).toEqual({ layout: layoutValue('weather') })
  })

  it.each([
    { account: {}, browser: {}, ends: {}, when: 'neither side is arranged' },
    {
      account: {},
      browser: { layout: layoutValue() },
      ends: { layout: layoutValue() },
      when: 'only this browser has a Layout',
    },
    {
      account: { layout: layoutValue(), settings: DIM_OFF },
      browser: {},
      ends: { layout: layoutValue(), settings: DIM_OFF },
      when: 'only the account has a Layout',
    },
    {
      account: { settings: DIM_OFF },
      browser: { settings: DIM_OFF },
      ends: { settings: DIM_OFF },
      when: 'both sides have the same settings',
    },
    {
      account: { layout: layoutValue('weather'), settings: DIM_OFF },
      browser: { layout: layoutValue() },
      choice: 'account' as const,
      ends: { layout: layoutValue('weather'), settings: DIM_OFF },
      when: 'both sides are arranged differently and the account’s is chosen',
    },
    {
      account: { layout: layoutValue('weather') },
      browser: { layout: layoutValue(), settings: DIM_OFF },
      choice: 'browser' as const,
      ends: { layout: layoutValue(), settings: DIM_OFF },
      when: 'both sides are arranged differently and this browser’s is chosen',
    },
  ])(
    'ends with one page and onboarding merged when $when',
    async ({ account, browser, choice, ends }) => {
      const server = await makeServer()
      const first = makeDevice(server)
      await first.save({ ...account, onboarding: { dismissed: ['there'], welcomed: true } })
      await first.signIn()

      const second = makeDevice(server)
      await second.save({ ...browser, onboarding: { dismissed: ['here'], welcomed: false } })
      await second.signIn()
      expect(second.sync.status.needsChoice).toBe(choice !== undefined)
      if (choice) {
        expect(await second.page()).toMatchObject(browser)
        expect(puts(second)).toEqual([])
        await second.sync.choose(choice)
        await quiet(server)
      }
      await first.view()

      const { onboarding, ...page } = await second.page()
      expect(page).toEqual(ends)
      const seen = onboarding as { dismissed: string[]; welcomed: boolean }
      expect([...seen.dismissed].sort()).toEqual(['here', 'there'])
      expect(seen.welcomed).toBe(true)
      expect(await first.page()).toEqual(await second.page())
      expect(await accountItems(second)).toEqual(await second.page())
    },
  )

  it('waits as a fourth device, and syncs once the picker frees a place', async () => {
    const server = await makeServer()
    const first = makeDevice(server)
    await first.save({ layout: layoutValue() })
    await first.signIn()
    await makeDevice(server).signIn()
    await makeDevice(server).signIn()
    const fourth = makeDevice(server)
    await fourth.signIn()

    const { state } = fourth.account
    if (state.status !== 'pending-device') throw new Error(`the fourth device is ${state.status}`)
    await fourth.view()
    expect(fourth.requests.filter(({ path }) => path.startsWith('/v1/sync'))).toEqual([])
    expect(await fourth.page()).toEqual({})

    // The oldest is the first device, listed last.
    await fourth.account.removeDevice(state.devices.at(-1)!.id)
    await quiet(server)
    expect(await fourth.page()).toEqual({ layout: layoutValue() })

    await first.view()
    expect(first.account.state).toEqual({ notice: 'signed-out-elsewhere', status: 'signed-out' })
    expect(await first.page()).toEqual({ layout: layoutValue() })
    const { length } = first.requests
    await first.save({ layout: layoutValue('weather') })
    await first.view()
    expect(first.requests).toHaveLength(length)
    await fourth.view()
    expect(await fourth.page()).toEqual({ layout: layoutValue() })
  })

  it('frees its place at sign-out, and once the server is back if it was down', async () => {
    const server = await makeServer()
    const [first, second, watcher] = [makeDevice(server), makeDevice(server), makeDevice(server)]
    for (const device of [first, second, watcher]) await device.signIn()
    const places = async () => {
      const listed = await watcher.account.devices()
      return listed.ok ? listed.value.length : listed.error
    }
    expect(await places()).toBe(3)

    await expect(first.account.signOut()).resolves.toMatchObject({ ok: true })
    expect(await places()).toBe(2)
    expect(await first.storage.getItem('local:account')).toBeNull()

    server.isUp = false
    await expect(second.account.signOut()).resolves.toMatchObject({ ok: false })
    server.isUp = true
    expect(await places()).toBe(2)
    await second.view()
    expect(await places()).toBe(1)
    expect(await second.storage.getItem('local:account')).toBeNull()
  })

  it('signs every device out when the account is deleted, and keeps each page', async () => {
    const server = await makeServer()
    const first = makeDevice(server)
    const second = makeDevice(server)
    await first.save({ layout: layoutValue() })
    await first.signIn()
    await second.signIn()

    await expect(first.account.deleteAccount()).resolves.toMatchObject({ ok: true })
    await second.view()

    for (const device of [first, second]) {
      expect(device.account.state.status).toBe('signed-out')
      expect(await device.page()).toEqual({ layout: layoutValue() })
    }
    for (const key of ['local:account', 'local:sync', 'local:sync-choice']) {
      expect(await first.storage.getItem(key)).toBeNull()
    }

    // Made again with the same address, the account starts over, its revisions too.
    await first.save({ layout: layoutValue('weather') })
    await first.signIn()
    await second.signIn()
    expect((await second.page()).layout).toEqual(layoutValue('weather'))
  })

  it('keeps the page while the server is down, and sends the change when it is back', async () => {
    const server = await makeServer()
    const first = makeDevice(server)
    const second = makeDevice(server)
    await first.signIn()
    await second.signIn()

    server.isUp = false
    await first.save({ layout: layoutValue() })
    await first.view()
    expect(await first.page()).toEqual({ layout: layoutValue() })
    expect(first.account.state.status).toBe('signed-in')

    server.isUp = true
    await first.view()
    await second.view()
    expect(await second.page()).toEqual({ layout: layoutValue() })
  })

  it('sends the change of a browser that was closed when the next tab opens', async () => {
    const server = await makeServer()
    const first = makeDevice(server)
    await first.signIn()
    first.stop()
    await first.save({ layout: layoutValue() })
    await quiet(server)
    expect(await accountItems(first)).toEqual({})
    first.stop = first.sync.start()
    await quiet(server)
    expect(await accountItems(first)).toEqual({ layout: layoutValue() })
  })
})

describe('what the server refuses', () => {
  it('refuses oversized and lower-version Layout writes and admits the reviewer sign-in', async () => {
    const server = await makeServer({ reviewer: true })
    const device = makeDevice(server)
    await device.signIn('reviewer@example.com')
    device.stop()
    const session = await device.account.session()
    const put = (value: unknown) =>
      device.account.send(session?.token, '/v1/sync/layout', {
        body: JSON.stringify({ value }),
        method: 'PUT',
      })

    expect((await put(layoutValue())).status).toBe(200)
    expect((await put({ v: 1, widgets: [] })).status).toBe(409)
    const bytes = (value: unknown) =>
      new TextEncoder().encode(`layout${JSON.stringify(value)}`).length
    const padded = (length: number) => ({ ...layoutValue(), padding: 'x'.repeat(length) })
    const room = 8192 - bytes(padded(0))
    expect((await put(padded(room))).status).toBe(200)
    expect((await put(padded(room + 1))).status).toBe(413)
    expect((await put({ ...layoutValue(), v: 3 })).status).toBe(200)
    expect((await put(layoutValue())).status).toBe(409)
  })

  it('sends an item that is too large once, and the next one that fits', async () => {
    const server = await makeServer()
    const device = makeDevice(server)
    await device.signIn()
    await device.save({ layout: { ...layoutValue(), padding: 'x'.repeat(9000) } })
    await quiet(server)
    await device.view()
    await device.view()
    expect(puts(device)).toHaveLength(1)
    await device.save({ layout: layoutValue() })
    await quiet(server)
    expect(await accountItems(device)).toEqual({ layout: layoutValue() })
  })

  it('takes a newer Layout from the account and never sends an older one over it', async () => {
    const server = await makeServer()
    const newerDevice = makeDevice(server)
    const device = makeDevice(server)
    await device.save({ layout: layoutValue() })
    await device.signIn()
    await newerDevice.signIn()
    const session = await newerDevice.account.session()
    const newer = { future: true, v: 3, widgets: [] }
    await newerDevice.account.send(session?.token, '/v1/sync/layout', {
      body: JSON.stringify({ value: newer }),
      method: 'PUT',
    })
    await device.save({ layout: layoutValue('weather') })
    await quiet(server)
    await device.view()

    expect(await device.page()).toEqual({ layout: newer })
    expect(await accountItems(device)).toEqual({ layout: newer })
  })
})
