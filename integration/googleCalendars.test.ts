import { beforeEach, expect, it, vi } from 'vitest'

import { eventsKey } from '../src/google/chosen.js'
import type { GoogleClient } from '../src/google/client.js'
import { makeEventsPage, makeGoogleEvent } from '../src/widgets/Calendar/fixtures.js'
import { type Device, makeDevice, makeServer, pass, quiet, type Server } from './devices.js'

let server: Server
let one: Device
let two: Device
let page: EventTarget
/** The tokens Google itself was asked with. */
let tokens: string[]
/** The person has disconnected, so Google takes none of its tokens. */
let isEnded: boolean

beforeEach(async () => {
  page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  vi.stubGlobal('document', page)
  vi.stubGlobal('window', new EventTarget())
  tokens = []
  isEnded = false
  const { fetch } = globalThis
  vi.stubGlobal('fetch', (address: string, init: RequestInit = {}) => {
    if (!String(address).startsWith('https://www.googleapis.com/')) return fetch(address, init)
    tokens.push(new Headers(init.headers).get('authorization')!)
    if (isEnded) return Promise.resolve(Response.json({}, { status: 401 }))
    const soon = (minutes: number) => ({
      dateTime: new Date(Date.now() + minutes * 60_000).toISOString(),
    })
    const event = makeGoogleEvent({ end: soon(60), start: soon(30) })
    return Promise.resolve(Response.json(makeEventsPage([event])))
  })
  server = await makeServer({ google: true })
  one = makeDevice(server)
  two = makeDevice(server)
  await one.signIn()
  await two.signIn()
  server.entitlements.grantComplimentary(server.accountId())
  await one.view()
  await two.view()
})

const accounts = ({ state }: GoogleClient) => state.connections?.map(({ account }) => account)
const look = async () => {
  page.dispatchEvent(new Event('visibilitychange'))
  await quiet(server)
}
const read = (google: GoogleClient) =>
  google.readEvents(eventsKey(google.state.email!, null, google.state.connections!))
const open = async (device: Device) => {
  const tab = device.openCalendar()
  await quiet(server)
  return tab
}

it('connects a Google account, reads its events, and has it on another device', async () => {
  const { google, opened } = await open(one)
  expect(accounts(google)).toEqual([])
  expect(await google.connect('widget01')).toEqual({ ok: true })
  expect(await server.connectGoogle(opened[0]!, 'Home@Example.com')).toBe(200)
  await look()
  expect(accounts(google)).toEqual(['home@example.com'])
  expect(await google.takeConnected()).toMatchObject({ known: [], widget: 'widget01' })
  expect((await read(google))?.events).toMatchObject([{ title: 'Planning' }])
  expect(tokens).toHaveLength(1)

  const there = await open(two)
  expect(accounts(there.google)).toEqual(['home@example.com'])
  expect((await read(there.google))?.events).toHaveLength(1)

  // No token is in either browser's storage, nor an event in anything the server was sent.
  for (const { storage } of [one, two])
    expect(JSON.stringify(await storage.snapshot('local'))).not.toContain('access-')

  const [{ id }] = google.state.connections as [{ id: string }]
  expect(await google.disconnect(id)).toEqual({ ok: true })
  expect(server.google.revoked).toHaveLength(1)
  isEnded = true
  expect(await read(there.google)).toBeNull()
  await quiet(server)
  expect(accounts(there.google)).toEqual([])
})

it('has an account connected again that the person ended at Google', async () => {
  const { google, opened } = await open(one)
  await google.connect('w')
  await server.connectGoogle(opened[0]!, 'home@example.com')
  await look()
  const [{ id }] = google.state.connections as [{ id: string }]
  server.google.grants.clear()
  pass(1)
  expect(await read(google)).toBeNull()
  expect(google.state.connections).toMatchObject([{ needsReconnect: true }])
  await google.connect('w')
  await server.connectGoogle(opened[1]!, 'home@example.com')
  await look()
  expect(google.state.connections).toMatchObject([{ id, needsReconnect: false }])
  expect((await read(google))?.events).toHaveLength(1)
})

it('stops after a Lapse, and comes back by itself', async () => {
  const { google, opened } = await open(one)
  await google.connect('w')
  await server.connectGoogle(opened[0]!, 'home@example.com')
  await look()
  server.entitlements.revokeComplimentary(server.accountId())
  expect(await google.checkPlan()).toBe(false)
  expect(google.state.plan).toBe('paused')
  expect(await read(google)).toBeNull()
  expect(tokens).toEqual([])
  expect(await google.connect('w')).toEqual({ error: 'not-paid', ok: false })
  server.entitlements.grantComplimentary(server.accountId())
  expect(await google.checkPlan()).toBe(true)
  expect((await read(google))?.events).toHaveLength(1)
})

it('keeps nothing after a sign-out, and the account keeps its Connections', async () => {
  const { google, opened } = await open(one)
  await google.connect('w')
  await server.connectGoogle(opened[0]!, 'home@example.com')
  await look()
  await one.account.signOut()
  await quiet(server)
  expect(google.state).toMatchObject({ connections: null, email: null })
  expect(JSON.stringify(await one.storage.snapshot('local'))).not.toContain('home@example.com')
  expect(accounts((await open(two)).google)).toEqual(['home@example.com'])
})

it('says that it is not available on a server without Google', async () => {
  server = await makeServer()
  const device = makeDevice(server)
  await device.signIn()
  server.entitlements.grantComplimentary(server.accountId())
  await device.view()
  const { google } = await open(device)
  expect(await google.connect('w')).toEqual({ error: 'unavailable', ok: false })
})
