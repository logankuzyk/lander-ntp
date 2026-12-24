import { once } from 'node:events'
import type { Server as HttpServer } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, vi } from 'vitest'

import { createApp } from '../server/src/app.js'
import { fakePrices, fakeWebhookSecret, type ServerConfig } from '../server/src/config.js'
import { Entitlements } from '../server/src/entitlements.js'
import { FakeGoogleGateway } from '../server/src/googleGateway.js'
import { FakeImageProcessor } from '../server/src/images.js'
import type { ObjectStore } from '../server/src/objectStore.js'
import { Seal } from '../server/src/seal.js'
import { FakeStripeGateway } from '../server/src/stripeGateway.js'
import { type Sweep, Sweeps } from '../server/src/sweeps.js'
import { AccountClient } from '../src/account/account.js'
import { createFavouritesItem, type Favourites } from '../src/backdrop/favourites.js'
import { includeOwnPhotos } from '../src/backdrop/photoChoice.js'
import { type Background, createBackgroundItem } from '../src/backdrop/storage.js'
import { BillingClient } from '../src/billing/client.js'
import { NO_ENTITLEMENT } from '../src/billing/shared/entitlement.js'
import { GoogleClient } from '../src/google/client.js'
import { checkLayout } from '../src/layout/slots/index.js'
import { createLayoutItem } from '../src/layout/storage.js'
import { createOnboardingItem, type Onboarding } from '../src/onboarding/storage.js'
import { OwnPhotosClient } from '../src/photos/own/client.js'
import { createIcons } from '../src/quickDial/iconStorage.js'
import { createUnusedIcons } from '../src/quickDial/unusedIcons.js'
import type { Settings } from '../src/settings/schema.js'
import { createSettingsItem } from '../src/settings/storage.js'
import { SyncClient } from '../src/sync/client.js'
import { createSyncedItems } from '../src/sync/items.js'
import { type FakeArea, fakeStorage } from './fakeStorage.js'
import { checkLogs, keepLogs, keepOutOfLogs } from './logs.js'

// Browsers with the extension's own account and sync clients, each over a storage of its own, and
// the server's own app, listening on a port as it does when deployed: what a request looks like by
// the time the app has it is part of what is tested.

export const EMAIL = 'person@example.com'
/** Where the server writes to its owner. */
export const OWNER = 'owner@example.com'
/** The stores' reviewers, who sign in with one code. */
export const REVIEWER = 'reviewer@example.com'
export const PAID_REVIEWER = 'paid-reviewer@example.com'
const REVIEWER_CODE = '246810'
const extensionOrigin = 'chrome-extension://ocglhjclnhfbgbccffinhioaangigioa'
const databases: DatabaseSync[] = []
const listeners: HttpServer[] = []
const devices: { stop: () => void }[] = []
/** How far everyone's clock is ahead. */
let ahead = 0
/** Whether time passes only when a test says so. */
let isStill = false
/** The server counts sign-ins by address, over every test. */
let addresses = 0

export type Request = { method: string; path: string }

// The server's own dependency, which this folder has none of.
const { serve } = createRequire(join(import.meta.dirname, '../server/package.json'))(
  '@hono/node-server',
) as {
  serve: (options: { fetch: unknown; hostname: string; port: number }) => HttpServer
}

export const now = () => Date.now() + ahead
export const pass = (minutes: number) => {
  if (isStill) vi.setSystemTime(Date.now() + minutes * 60_000)
  else ahead += minutes * 60_000
}
/** Stops the clock at a moment, for the pages as well, which go by `Date`. Timers go on. */
export const stopClock = (at: string) => {
  isStill = true
  vi.setSystemTime(at)
}

/** `selling` opens Checkout to everyone. */
type ServerOptions = {
  billing?: boolean
  google?: boolean
  photos?: boolean
  reviewer?: boolean
  selling?: boolean
}

/** The work of a night, which a test runs by its name. */
class Nights extends Sweeps {
  readonly work = new Map<string, Sweep>()

  override register(name: string, run: Sweep): void {
    this.work.set(name, run)
  }
}

export async function makeServer(options: ServerOptions = {}) {
  const db = new DatabaseSync(':memory:')
  databases.push(db)
  const mail: { text: string; to: string }[] = []
  let config: ServerConfig = {
    authSecret: 'a'.repeat(32),
    ...(options.billing
      ? {
          billing: {
            checkoutTaxMode: 'managed_payments' as const,
            fakeStripe: true,
            prices: fakePrices,
            sellingEnabled: options.selling ?? false,
            stripeMode: 'test' as const,
            webhookSecret: fakeWebhookSecret,
          },
        }
      : {}),
    databasePath: ':memory:',
    mailReplyTo: OWNER,
    nodeEnv: 'test',
    ...(options.photos ? { photos: { directory: 'none', totalBytes: 1_000_000 } } : {}),
    port: 3000,
    serverUrl: 'http://localhost:3000',
    trustAnyExtensionOrigin: false,
    trustedExtensionIds: ['ocglhjclnhfbgbccffinhioaangigioa'],
    trustProxyHeader: 'x-test-client-ip',
    ...(options.reviewer
      ? {
          reviewerCode: REVIEWER_CODE,
          reviewerEmail: REVIEWER,
          reviewerPaidEmail: PAID_REVIEWER,
        }
      : {}),
  }
  const objectStore: ObjectStore = {
    delete: async () => undefined,
    get: async () => undefined,
    list: async () => [],
    put: async () => undefined,
  }
  /** The files of own photos, by their key in the bucket. */
  const photoFiles = new Map<string, Uint8Array>()
  const photoStore: ObjectStore = {
    delete: async (key) => void photoFiles.delete(key),
    get: async (key) => photoFiles.get(key),
    list: async () => [...photoFiles.keys()].map((key) => ({ key })),
    put: async (key, value) => void photoFiles.set(key, value),
  }
  const images = new FakeImageProcessor()
  const google = new FakeGoogleGateway()
  const stripe = new FakeStripeGateway()
  /** One process of the server. What it has in memory goes with it, and the database stays. */
  const run = async () => {
    const sweeps = new Nights({ now: () => new Date(now()) })
    const app = await createApp({
      ...(options.billing ? { stripe } : {}),
      clock: { now: () => new Date(now()) },
      config,
      db,
      getClientAddress: () => '127.0.0.1',
      ...(options.google
        ? { google: { gateway: google, seal: new Seal([Buffer.alloc(32, 7)]) } }
        : {}),
      mailer: {
        send: async ({ text, to }) => {
          mail.push({ text, to })
          keepOutOfLogs(...(text.match(/\b\d{6}\b/g) ?? []))
        },
      },
      objectStore,
      ...(options.photos ? { photos: { images, store: photoStore } } : {}),
      sweeps,
    })
    const listener = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 })
    listeners.push(listener)
    if (!listener.listening) await once(listener, 'listening')
    return { sweeps, url: `http://127.0.0.1:${(listener.address() as AddressInfo).port}` }
  }
  let process = await run()
  const server = {
    accountId: (email = EMAIL) =>
      (db.prepare('SELECT id FROM user WHERE email = ?').get(email) as { id: string }).id,
    /** Has the account add no more photos, as the owner does. */
    blockPhotos: (email = EMAIL) =>
      db
        .prepare(
          "INSERT INTO own_photo_block (user_id, created_at) SELECT id, '' FROM user WHERE email = ?",
        )
        .run(email),
    config: () => config,
    /** Goes through the pages that `address` leads to, as a person who has this Google account. */
    connectGoogle: async (address: string, googleAccount: string, scopes?: string[]) => {
      const visit = (path: string, cookie = '') =>
        fetch(`${server.url}${path}`, { headers: { cookie } })
      const { pathname, search } = new URL(address)
      const first = await visit(`${pathname}${search}`)
      const cookie = first.headers.get('set-cookie')?.split(';')[0]
      const state = /state=([\w-]+)/.exec(await first.text())?.[1]
      const code = `code-${googleAccount}`
      google.codes.set(code, { account: googleAccount, scopes })
      return (await visit(`/google/callback?state=${state}&code=${code}`, cookie)).status
    },
    entitlements: new Entitlements(db, { now: () => new Date(now()) }),
    google,
    images,
    inFlight: 0,
    /** A server from before Lander Plus, as far as a device can tell. */
    isOlder: false,
    isUp: true,
    mail,
    /** Does one part of the work of a night. */
    night: async (name: 'google' | 'photos' | 'stripe') => {
      await process.sweeps.work.get(name)!(new AbortController().signal)
    },
    photoFiles,
    requests: [] as Request[],
    /** Another process takes over the database, with these settings changed. */
    restart: async (changed: Partial<ServerConfig> = {}) => {
      config = { ...config, ...changed }
      process = await run()
      server.url = process.url
    },
    stripe,
    url: process.url,
  }
  return server
}

export type Server = Awaited<ReturnType<typeof makeServer>>
export type Device = ReturnType<typeof makeDevice>

/** The network between one browser and the server. */
export function makeNetwork(server: Server) {
  addresses += 1
  const clientIp = `10.0.${addresses >> 8}.${addresses & 255}`
  const requests: Request[] = []
  /** The text of every answer that is no picture. */
  const answers: string[] = []
  const send = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const { pathname, search } = new URL(String(input))
    const request = { method: init.method ?? 'GET', path: pathname }
    requests.push(request)
    if (!server.isUp) throw new TypeError('Failed to fetch')
    server.requests.push(request)
    const headers = new Headers(init.headers)
    headers.set('origin', extensionOrigin)
    headers.set('x-test-client-ip', clientIp)
    server.inFlight += 1
    try {
      if (server.isOlder && /^\/v1\/(billing|google|photos)\b/.test(request.path)) {
        return Response.json({ error: 'not_found' }, { status: 404 })
      }
      const response = await fetch(`${server.url}${pathname}${search}`, { ...init, headers })
      keepOutOfLogs(response.headers.get('set-auth-token'))
      if (response.headers.get('content-type')?.startsWith('image/')) return response
      const text = await response.text()
      answers.push(text)
      for (const [, key] of text.matchAll(/"calendarKey":"([^"]+)"/g)) keepOutOfLogs(key)
      const { headers: said, status } = response
      const body = server.isOlder && status === 200 ? asOlder(request.path, text) : text
      return new Response(body || null, { headers: said, status })
    } finally {
      server.inFlight -= 1
    }
  }
  return { answers, requests, send }
}

/** An answer without what servers have said since Lander Plus. */
function asOlder(path: string, text: string): string {
  if (!['/v1/me', '/v1/sync'].includes(path)) return text
  return JSON.stringify({ ...JSON.parse(text), entitlement: undefined, preview: undefined })
}

/**
 * The storage of an extension from before Lander Plus. Its sync differs from the one here in one
 * thing: it neither keeps a plan nor misses one, and so never reads the account in full for it.
 */
function withoutPlans(storage: ReturnType<typeof fakeStorage>): ReturnType<typeof fakeStorage> {
  const none = {
    getValue: async () => {
      const account = await storage.getItem<{ email: string }>('local:account')
      return { email: account?.email, entitlement: NO_ENTITLEMENT, preview: false }
    },
    removeValue: async () => {},
    setValue: async () => {},
    watch: () => () => {},
  }
  const defineItem = (key: string, options?: { fallback?: unknown }) =>
    key === 'local:entitlement' ? none : storage.defineItem(key as never, options as never)
  return { ...storage, defineItem: defineItem as typeof storage.defineItem }
}

/**
 * A browser with a new tab open. `area` is its own copy of what its browser sync carries. With
 * `isOlder` its extension is from before Lander Plus.
 */
export function makeDevice(server: Server, area?: FakeArea, { isOlder = false } = {}) {
  const storage = isOlder ? withoutPlans(fakeStorage(area)) : fakeStorage(area)
  const network = makeNetwork(server)
  const send: typeof network.send = async (input, init = {}) => {
    const response = await network.send(input, init)
    if (init.method === 'PUT' && device.losesAnswer) {
      device.losesAnswer = false
      await response.arrayBuffer()
      throw new TypeError('Failed to fetch')
    }
    return response
  }
  const account = new AccountClient({ fetch: send, storage })
  const page = {
    background: createBackgroundItem(storage),
    favourites: createFavouritesItem(storage),
    icons: createIcons(storage),
    layout: createLayoutItem(storage),
    onboarding: createOnboardingItem(storage),
    settings: createSettingsItem(storage),
  }
  const unused = createUnusedIcons(storage, page.icons)
  let look = () => {}
  let lockTail: Promise<unknown> = Promise.resolve()
  const sync = new SyncClient({
    account,
    items: createSyncedItems(storage, page),
    lock: (run) => {
      const mine = lockTail.then(run)
      lockTail = mine.catch(() => {})
      return mine
    },
    now,
    page: ({ back }) => {
      look = back
      return () => {
        look = () => {}
      }
    },
    sendAfterMs: 0,
    storage,
  })
  const device = {
    account,
    answers: network.answers,
    /** Stores items as browser sync or an older Lander would. */
    arrive: async (items: Record<string, unknown>) => {
      for (const [name, value] of Object.entries(items)) {
        await storage.setItem(`sync:${name}`, value)
      }
    },
    /** Saves items as the page does when a person changes them. */
    edit: async (items: Record<string, unknown>) => {
      if ('background' in items) await page.background.setValue(items.background as Background)
      if ('favourites' in items) await page.favourites.setValue(items.favourites as Favourites)
      if ('layout' in items) await page.layout.setValue(checkLayout(items.layout))
      if ('onboarding' in items) await page.onboarding.setValue(items.onboarding as Onboarding)
      if ('settings' in items) await page.settings.setValue(items.settings as Settings)
    },
    /** The icons this browser has, by id, and how the page stores one and lets go of one. */
    icons: {
      all: async () => {
        const ids = (await page.icons.ids()).sort()
        const values = await Promise.all(ids.map((id) => storage.getItem(`sync:icon:${id}`)))
        return Object.fromEntries(ids.map((id, at) => [id, (values[at] as { data: string }).data]))
      },
      release: unused.releaseIcon,
      save: page.icons.saveIcon,
    },
    isOpen: true,
    /** Whether the answer to the next thing it sends is lost, though the server has taken it. */
    losesAnswer: false,
    open: () => {
      if (!device.isOpen) device.stopSync = sync.start()
      device.isOpen = true
    },
    /** A tab that shows the account's plan. */
    openBilling: () => {
      const billing = new BillingClient({ account, storage })
      devices.push({ stop: billing.start() })
      return billing
    },
    /** A tab with a Calendar on its page. `opened` has the addresses it opened tabs at. */
    openCalendar: () => {
      const opened: string[] = []
      const google = new GoogleClient({
        account,
        openTab: async (address) => opened.push(address),
        serverUrl: 'http://localhost:3000',
        storage,
      })
      const stops = [google.start(), google.watch()]
      devices.push({ stop: () => stops.forEach((stop) => stop()) })
      return { google, opened }
    },
    /** A tab with the settings open on the account's own photos. */
    openPhotos: () => {
      const photos = new OwnPhotosClient({
        account,
        onFirstPhoto: () => includeOwnPhotos(page.background),
        retryMs: [1, 1, 1],
        storage,
      })
      const stops = [photos.start(), photos.watch()]
      devices.push({ stop: () => stops.forEach((stop) => stop()) })
      return photos
    },
    /** The page as this browser has it stored. */
    page: async () => {
      const items: Record<string, unknown> = {
        background: null,
        favourites: null,
        layout: null,
        onboarding: null,
        settings: null,
      }
      for (const name of Object.keys(items)) items[name] = await storage.getItem(`sync:${name}`)
      return Object.fromEntries(Object.entries(items).filter(([, value]) => value !== null))
    },
    requests: network.requests,
    server,
    signIn: async (email = EMAIL) => {
      expect(await account.sendCode(email)).toMatchObject({ ok: true })
      expect(await account.verify(email, codeFor(server, email))).toMatchObject({ ok: true })
      await quiet(server)
    },
    stop: () => {
      if (device.isOpen) device.stopSync()
      device.isOpen = false
    },
    stopSync: sync.start(),
    storage,
    sync,
    /** Opens a tab, or comes back to the one that is open, a minute later. */
    view: async () => {
      pass(1)
      if (device.isOpen) look()
      else device.open()
      await quiet(server)
      // As the page does when it opens, and when its Layout changes.
      await unused.pruneIcons(now())
    },
  }
  devices.push(device)
  return device
}

/** The code a person signs in with, from the last email they were sent. */
export function codeFor({ mail }: Server, email: string): string {
  if ([PAID_REVIEWER, REVIEWER].includes(email)) return REVIEWER_CODE
  return mail
    .filter(({ to }) => to === email)
    .at(-1)!
    .text.match(/\b\d{6}\b/)![0]
}

/** A picture that differs by name. No test looks into one. */
export const picture = (name: string) =>
  `data:image/webp;base64,${Buffer.from(name.padEnd(12)).toString('base64')}`

/** A Layout of Quick dials, each with its icon's id. */
export const dials = (...ids: string[]) => ({
  v: 2,
  widgets: ids.map((icon, at) => ({
    id: `dial000${at}`,
    options: { icon, label: '', url: 'https://example.com' },
    slot: 'bottom-centre',
    type: 'quick-dial',
  })),
})

/** Waits until nothing has been asked of the server for a moment, so that what is not sent can be told. */
export async function quiet(server: Server) {
  let seen = -1
  for (let still = 0; still < 4;) {
    still = server.inFlight === 0 && seen === server.requests.length ? still + 1 : 0
    seen = server.requests.length
    await new Promise((resolve) => setTimeout(resolve, 3))
  }
}

/** The account's items, as another browser would read them. */
export async function accountItems(device: Device) {
  const session = await device.account.session()
  const response = await device.account.send(session?.token, '/v1/sync')
  const { items } = (await response.json()) as { items: Record<string, { value: unknown }> }
  return Object.fromEntries(Object.entries(items).map(([name, { value }]) => [name, value]))
}

/** The names of the account's icons, as another browser would read them. */
export async function accountIcons(device: Device) {
  const session = await device.account.session()
  const response = await device.account.send(session?.token, '/v1/sync')
  return ((await response.json()) as { icons: string[] }).icons
}

export const puts = ({ requests }: { requests: Request[] }) =>
  requests.filter(({ method }) => method === 'PUT').map(({ path }) => path)

beforeEach(() => {
  ahead = 0
  keepLogs()
  keepOutOfLogs(REVIEWER_CODE)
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
  if (isStill) vi.useRealTimers()
  isStill = false
  checkLogs()
})
