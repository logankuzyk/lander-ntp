import { setMaxListeners } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ERROR_COPY } from '../src/account/errors.js'
import { billingWords } from '../src/billing/copy.js'
import type { PlanId } from '../src/billing/shared/plans.js'
import { type ChosenCalendar, eventsKey } from '../src/google/chosen.js'
import { canAdd } from '../src/layout/limit.js'
import { checkLayout } from '../src/layout/slots/index.js'
import { MANIFEST_CACHE_SHAPE, manifestCache } from '../src/photos/storage.js'
import { fakeCaches } from '../src/test/fakeCaches.js'
import { makeManifest } from '../src/test/fixtures.js'
import {
  accountItems,
  type Device,
  dials,
  EMAIL,
  makeDevice,
  makeServer,
  OWNER,
  PAID_REVIEWER,
  pass,
  quiet,
  REVIEWER,
  type Server,
  stopClock,
} from './devices.js'
import { COLLEAGUE, fakeGoogleApi } from './googleApi.js'
import { takeErrors } from './logs.js'
import { buy, change, end, inDays, loseDispute, openCheckout, refund, sendEvent } from './stripe.js'

// What a person goes through who pays for Lander Plus, over several devices and all that it adds.
// What one feature does by itself is in its own file.

const DAY = 24 * 60
const GOOGLE_ACCOUNT = 'home@example.com'
let page: EventTarget
let api: ReturnType<typeof fakeGoogleApi>

beforeEach(async () => {
  stopClock('2027-01-04T09:00:00.000Z')
  page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  // Every tab of every device listens to it.
  setMaxListeners(100, page)
  vi.stubGlobal('document', page)
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('caches', fakeCaches())
  vi.stubEnv('BROWSER', 'chrome')
  await offer(false)
  api = fakeGoogleApi()
})

/** Opens the Offer to everyone, or closes it, as the website's manifest does. */
const offer = (chrome: boolean) =>
  manifestCache.setValue({
    data: { ...makeManifest([]), paid: { chrome } },
    etag: null,
    fetchedAt: Date.now(),
    shape: MANIFEST_CACHE_SHAPE,
  })

const sellingServer = (options = {}) =>
  makeServer({ billing: true, google: true, photos: true, selling: true, ...options })

/** So long after the last that the server sends another code, while a device that waits still may. */
async function signIn(server: Server, email?: string, options = {}): Promise<Device> {
  pass(13)
  const device = makeDevice(server, undefined, options)
  await device.signIn(email)
  return device
}

async function signInMany(server: Server, count: number): Promise<Device[]> {
  const devices: Device[] = []
  while (devices.length < count) devices.push(await signIn(server))
  return devices
}

const quickDials = (count: number) =>
  dials(...Array.from({ length: count }, (_, at) => `icon000${at}`))

/** A tab with all that a plan is seen in. */
async function openTab(device: Device) {
  const billing = device.openBilling()
  const photos = device.openPhotos()
  const { google, opened } = device.openCalendar()
  await quiet(device.server)
  return {
    addPhoto: async (name: string) => {
      photos.clearFailed()
      photos.add([new File([name], name)])
      await vi.waitFor(() => expect(photos.state.uploading).toBeNull())
      await quiet(device.server)
      return photos.state.failed.map(({ reason }) => reason)
    },
    billing,
    /** Whether the Add menu would add another Widget to the page of this device. */
    canAdd: async () =>
      canAdd(
        checkLayout(((await device.page()) as { layout: unknown }).layout),
        billing.state.capabilities?.widgets,
      ),
    connect: async (account = GOOGLE_ACCOUNT) => {
      expect(await google.connect('widget01')).toEqual({ ok: true })
      expect(await device.server.connectGoogle(opened.at(-1)!, account)).toBe(200)
      await look(device)
    },
    google,
    lastEvents: async () => {
      const { connections, email } = google.state
      return (await google.events.get(eventsKey(email!, null, connections!)))?.data.events
    },
    photos,
    /** From the main calendar, unless others are ticked. */
    readEvents: async (ticked: ChosenCalendar[] | null = null) => {
      const { connections, email } = google.state
      const key = eventsKey(email!, ticked, connections!)
      const data = await google.readEvents(key)
      if (data) await google.events.set(key, { data, fetchedAt: Date.now() })
      return data?.events.map(({ title }) => title) ?? null
    },
  }
}
type Tab = Awaited<ReturnType<typeof openTab>>

/** Everyone comes back to their tab a minute later. */
async function look(...devices: Device[]) {
  pass(1)
  page.dispatchEvent(new Event('visibilitychange'))
  for (const device of devices) await device.view()
  await quiet(devices[0]!.server)
}

const photoIds = ({ photos }: Tab) => photos.state.photos?.map(({ id }) => id)
const accounts = ({ google }: Tab) => google.state.connections?.map(({ account }) => account)
const ownerMail = ({ mail }: Server) => mail.filter(({ to }) => to === OWNER)
const paths = ({ requests }: Device) => requests.map(({ method, path }) => `${method} ${path}`)

/** An account that pays, with more of everything than is free: on five devices unless said. */
async function payingAccount({ devices: count = 5, plan = 'yearly' as PlanId } = {}) {
  const server = await sellingServer()
  const [first, second, ...rest] = await signInMany(server, Math.min(count, 3))
  const subscription = await buy(first!, plan)
  await look(first!, second!)
  rest.push(...(await signInMany(server, count - Math.min(count, 3))))
  const devices = [first!, second!, ...rest]
  await first!.edit({ layout: quickDials(10) })
  await quiet(server)
  const here = await openTab(first!)
  expect(await here.addPhoto('one.jpg')).toEqual([])
  expect(await here.addPhoto('two.jpg')).toEqual([])
  await here.connect()
  expect(await here.readEvents()).toEqual(['Planning'])
  const there = await openTab(second!)
  await look(...devices)
  return { devices, first: first!, here, second: second!, server, subscription, there }
}

describe('paying', () => {
  it('opens everything on every device, with no more than a signed event', async () => {
    const server = await sellingServer()
    const [first, second, third] = (await signInMany(server, 3)) as [Device, Device, Device]
    await first.edit({ layout: quickDials(8) })
    await quiet(server)
    const [here, there] = [await openTab(first), await openTab(second)]
    await look(first, second)

    // What a free account has.
    expect(await here.canAdd()).toBe(false)
    expect(await here.addPhoto('one.jpg')).toEqual(['not-paid'])
    expect(await here.google.connect('widget01')).toEqual({ error: 'not-paid', ok: false })
    const fourth = await signIn(server)
    expect(fourth.account.state).toMatchObject({ mustRemove: 1, status: 'pending-device' })

    const payOnPage = await openCheckout(first, 'yearly')
    const isPaid = () => server.entitlements.capabilities(server.accountId()).paid
    // Whoever is not Stripe pays for nothing.
    const forged = { subscription: 'sub_forged' }
    const type = 'checkout.session.completed'
    expect(await sendEvent(server, type, forged, { secret: 'whsec_other' })).toBe(400)
    expect(isPaid()).toBe(false)
    await payOnPage()
    expect(isPaid()).toBe(true)

    // The second device hears of it from its sync alone, and then its Calendar may ask.
    second.requests.length = 0
    await second.view()
    expect(paths(second)).toEqual(['GET /v1/sync', 'GET /v1/google'])
    expect(there.billing.state).toMatchObject({
      capabilities: { devices: 10, paid: true },
      entitlement: { plan: 'yearly', state: 'active' },
      offer: { manage: true, upgrade: false },
    })
    await look(first, second)
    expect(here.billing.state.checkout.waiting).toBe(false)

    expect(await here.canAdd()).toBe(true)
    await first.edit({ layout: quickDials(9) })
    await quiet(server)
    await second.view()
    expect((await second.page()).layout).toEqual(quickDials(9))

    // The one that waited was let in by the event, as it may ask after its wait is over. It finds the page.
    pass(16)
    await fourth.account.refresh()
    await quiet(server)
    expect(fourth.account.state.status).toBe('signed-in')
    expect((await fourth.page()).layout).toEqual(quickDials(9))

    expect(await here.addPhoto('two.jpg')).toEqual([])
    await here.connect()
    await look(first, second)
    expect(photoIds(there)).toEqual(photoIds(here))
    expect(photoIds(there)).toHaveLength(1)
    // Its list of Connections is read every few hours, or as the settings show it.
    await there.google.refresh()
    expect(accounts(there)).toEqual([GOOGLE_ACCOUNT])
    expect(await there.readEvents()).toEqual(['Planning'])

    const more = await signInMany(server, 6)
    expect(more.map(({ account }) => account.state.status)).toEqual(Array(6).fill('signed-in'))
    const eleventh = await signIn(server)
    expect(eleventh.account.state).toMatchObject({ mustRemove: 1, status: 'pending-device' })
    expect(await third.account.signOut()).toMatchObject({ ok: true })
    await eleventh.account.refresh()
    expect(eleventh.account.state.status).toBe('signed-in')
  })

  it('that goes wrong at a renewal changes nothing while Stripe tries, and then is a Lapse', async () => {
    const { devices, first, here, second, server, subscription, there } = await payingAccount()
    const kept = photoIds(here)
    pass(365 * DAY - 60)
    await change(server, subscription, { status: 'past_due' }, 'invoice.payment_failed')
    await look(...devices.slice(0, 2))
    // The sessions of a year ago are over, so everyone signs in again.
    expect(first.account.state.status).toBe('signed-out')
    for (const device of devices) {
      pass(13)
      await device.signIn()
    }
    await look(...devices)
    expect(there.billing.state.capabilities).toMatchObject({ paid: true, paymentFailed: true })
    expect(await there.canAdd()).toBe(true)
    expect(await there.addPhoto('three.jpg')).toEqual([])
    await there.google.refresh()
    expect(await there.readEvents()).toEqual(['Planning'])
    // Five devices, so more than are free, were let in.
    expect(devices.map(({ account }) => account.state.status)).toEqual(Array(5).fill('signed-in'))
    pass(14 * DAY)
    await look(...devices)
    expect(there.billing.state.capabilities?.paid).toBe(true)

    await end(server, subscription)
    await look(...devices)
    for (const tab of [here, there]) {
      expect(tab.billing.state).toMatchObject({
        capabilities: { lapsed: true, paid: false },
        entitlement: { endedAt: expect.stringMatching(/^2028-/), state: 'ended' },
        offer: { manage: true, upgrade: false },
      })
      expect(await tab.canAdd()).toBe(false)
    }
    // Nothing is removed.
    for (const device of devices) expect((await device.page()).layout).toEqual(quickDials(10))
    expect(photoIds(there)).toEqual(expect.arrayContaining(kept!))
    expect(photoIds(there)).toHaveLength(3)
    expect((await there.photos.thumbnail(kept![0]!))?.size).toBe(100)
    expect(await there.addPhoto('four.jpg')).toEqual(['not-paid'])
    const asked = api.tokens.length
    expect(there.google.state.plan).toBe('paused')
    expect(await there.readEvents()).toBeNull()
    expect(api.tokens).toHaveLength(asked)
    expect(accounts(there)).toEqual([GOOGLE_ACCOUNT])

    // All five stay, and still sync.
    const layout = quickDials(9)
    await second.edit({ layout })
    await quiet(server)
    await devices[4]!.view()
    expect((await devices[4]!.page()).layout).toEqual(layout)
    // A new one waits until there are two.
    const sixth = await signIn(server)
    expect(sixth.account.state).toMatchObject({ mustRemove: 3, status: 'pending-device' })
    const { devices: listed } = sixth.account.state as {
      devices: { current: boolean; id: string }[]
    }
    const others = listed.filter(({ current }) => !current)
    expect(others).toHaveLength(5)
    for (const [at, { id }] of others.slice(0, 3).entries()) {
      expect(sixth.account.state).toMatchObject({ mustRemove: 3 - at, status: 'pending-device' })
      expect(await sixth.account.removeDevice(id)).toMatchObject({ ok: true })
    }
    expect(sixth.account.state.status).toBe('signed-in')
  })
})

describe('a plan that ends', () => {
  it('at the end of the period, when it was cancelled, and never by the clock', async () => {
    const { first, here, second, server, subscription, there } = await payingAccount({
      devices: 2,
      plan: 'monthly',
    })
    const { periodEnd } = server.stripe.subscriptions.get(subscription)!
    await change(server, subscription, { cancelsAt: periodEnd })
    await look(first, second)
    expect(there.billing.state).toMatchObject({
      capabilities: { paid: true },
      entitlement: { cancelsAt: periodEnd.toISOString(), state: 'active' },
    })
    expect(await there.addPhoto('three.jpg')).toEqual([])
    // Stripe's word is late.
    pass(31 * DAY)
    await look(first, second)
    expect(there.billing.state.capabilities?.paid).toBe(true)
    await end(server, subscription)
    await look(first, second)
    for (const tab of [here, there]) expect(tab.billing.state.capabilities?.lapsed).toBe(true)
  })

  it.each([
    ['a full refund', refund],
    ['a dispute that was lost', loseDispute],
  ])('at once with %s, for good', async (name, giveBack) => {
    const { first, here, second, server, subscription, there } = await payingAccount({ devices: 2 })
    await giveBack(server, subscription)
    // Stripe charges for it no more.
    expect(server.stripe.subscriptions.get(subscription)?.closed).toBe(true)
    await look(first, second)
    for (const tab of [here, there]) {
      expect(tab.billing.state.entitlement?.state).toBe('ended')
      expect(tab.google.state.plan).toBe('paused')
      expect(photoIds(tab)).toHaveLength(2)
    }
    expect(await there.addPhoto('three.jpg')).toEqual(['not-paid'])
    // What was on its way when it ended.
    await change(server, subscription, {}, 'invoice.paid')
    await look(first, second)
    expect(there.billing.state.entitlement?.state).toBe('ended')
    // Only a dispute is for the owner to act on, as a refund is their own doing.
    expect(takeErrors()).toEqual(
      name.includes('dispute')
        ? ['Asking Stripe to cancel, after a refund or a lost dispute. Refund what was paid since']
        : [],
    )
  })

  it('and is paid for again within 30 days, which brings Google back as it was', async () => {
    const { first, here, second, server, subscription, there } = await payingAccount({ devices: 2 })
    const connections = there.google.state.connections
    await end(server, subscription)
    await look(first, second)
    pass(29 * DAY)
    await server.night('google')
    await look(first, second)
    expect(await there.readEvents()).toBeNull()
    await buy(first, 'monthly')
    await look(first, second)
    for (const tab of [here, there]) {
      expect(tab.billing.state.entitlement).toMatchObject({ plan: 'monthly', state: 'active' })
      expect(await tab.readEvents()).toEqual(['Planning'])
    }
    expect(there.google.state.connections).toEqual(connections)
    expect(server.google.revoked).toEqual([])
    expect(await there.addPhoto('three.jpg')).toEqual([])
    expect(photoIds(there)).toHaveLength(3)
  })

  it('and is paid for again, with the calendars that were ticked, by codes that name nobody', async () => {
    const { first, here, second, server, subscription, there } = await payingAccount({ devices: 2 })
    const [{ id: connection }] = here.google.state.connections as [{ id: string }]
    const { calendars } = await here.google.listCalendars(connection)
    expect(calendars.map(({ name }) => name)).toEqual(['home@example.com', 'Sam'])
    const layout = {
      v: 2,
      widgets: [
        {
          id: 'widget01',
          options: { calendars: [{ calendar: calendars[1]!.id, connection }] },
          slot: 'middle-right',
          type: 'calendar',
        },
      ],
    }
    await first.edit({ layout })
    await quiet(server)
    await look(first, second)
    const ticked = async (device: Device) =>
      ((await device.page()).layout as typeof layout).widgets[0]!.options.calendars
    for (const [device, tab] of [
      [first, here],
      [second, there],
    ] as const) {
      expect(await tab.readEvents(await ticked(device))).toEqual(['Offsite'])
    }

    await end(server, subscription)
    await look(first, second)
    expect(await there.readEvents(await ticked(second))).toBeNull()
    pass(29 * DAY)
    await server.night('google')
    await buy(first)
    await look(first, second)
    // In a tab that was opened since, too, which has to find what the code is for.
    for (const tab of [there, await openTab(second)]) {
      expect(await tab.readEvents(await ticked(second))).toEqual(['Offsite'])
    }
    // The colleague's address is in neither browser, nor in what it syncs, nor at the server.
    for (const { answers, storage } of [first, second]) {
      for (const area of ['local', 'sync'] as const) {
        expect(JSON.stringify(await storage.snapshot(area))).not.toContain(COLLEAGUE)
      }
      expect(answers.join()).not.toContain(COLLEAGUE)
    }
    expect(JSON.stringify(await accountItems(first))).toContain(calendars[1]!.id)
  })

  it('and is paid for again later, which brings everything back but Google', async () => {
    const { first, here, second, server, subscription, there } = await payingAccount({ devices: 2 })
    await end(server, subscription)
    await look(first, second)
    pass(30 * DAY)
    await server.night('google')
    expect(server.google.revoked).toHaveLength(1)
    expect(server.google.grants.size).toBe(0)
    await look(first, second)
    expect(accounts(there)).toEqual([])
    await buy(first)
    await look(first, second)
    for (const tab of [here, there]) {
      expect(tab.google.state).toMatchObject({ connections: [], plan: 'on' })
    }
    expect(photoIds(there)).toHaveLength(2)
    expect(await there.canAdd()).toBe(true)
    await there.connect()
    expect(await there.readEvents()).toEqual(['Planning'])
  })
})

describe('the Offer', () => {
  it('that is closed takes nothing from an account that pays, and offers nothing', async () => {
    const { first, here, second, server, there } = await payingAccount({ devices: 2 })
    await server.restart({ billing: { ...server.config().billing!, sellingEnabled: false } })
    await offer(false)
    await look(first, second)
    for (const tab of [here, there]) {
      expect(tab.billing.state.offer).toEqual({ manage: true, upgrade: false })
      expect(tab.billing.state.capabilities?.paid).toBe(true)
      expect(tab.google.state).toMatchObject({ isOnOffer: false, plan: 'on' })
    }
    expect(await there.canAdd()).toBe(true)
    expect(await there.addPhoto('three.jpg')).toEqual([])
    expect(await there.readEvents()).toEqual(['Planning'])
    // The card can be changed, and the plan cancelled, whatever is on sale.
    vi.spyOn(server.stripe, 'createPortalSession').mockResolvedValue({
      url: 'https://billing.stripe.com/p/session',
    })
    expect(await there.billing.openPortal()).toEqual({ ok: true })
  })

  it('is for a free account while it is open, and for a preview account while it is not', async () => {
    const server = await sellingServer({ selling: false })
    const person = await signIn(server)
    const preview = await signIn(server, 'preview@example.com')
    server.entitlements.markPreview(server.accountId('preview@example.com'))
    const [free, early] = [await openTab(person), await openTab(preview)]
    await look(person, preview)
    expect(free.billing.state.offer.upgrade).toBe(false)
    expect(early.billing.state.offer.upgrade).toBe(true)
    expect(early.google.state.isOnOffer).toBe(true)
    // The switch of the server holds, also for a page that has not heard that it is closed.
    await offer(true)
    await look(person)
    expect(free.billing.state.offer.upgrade).toBe(true)
    expect(await free.billing.startCheckout('yearly')).toEqual({ error: 'selling-off', ok: false })
    expect(server.stripe.sessions).toEqual([])

    await buy(preview)
    await look(preview)
    expect(early.billing.state.capabilities?.paid).toBe(true)
    expect(early.billing.state.offer.upgrade).toBe(false)
    expect(server.entitlements.capabilities(server.accountId()).paid).toBe(false)
  })

  it('names each refusal of Checkout', async () => {
    const server = await sellingServer()
    const devices = await signInMany(server, 3)
    const fourth = await signIn(server)
    const start = (device: Device) => device.openBilling().startCheckout('yearly')
    expect(await start(fourth)).toEqual({ error: 'pending-device', ok: false })
    expect(await start(makeDevice(server))).toEqual({ error: 'signed-out', ok: false })
    const [device] = devices as [Device]
    const billing = device.openBilling()
    expect(await billing.startCheckout('weekly' as PlanId)).toEqual({
      error: 'unavailable',
      ok: false,
    })
    server.isUp = false
    expect(await start(device)).toEqual({ error: 'network', ok: false })
    server.isUp = true
    vi.spyOn(server.stripe, 'createCheckoutSession').mockRejectedValueOnce(new Error(EMAIL))
    expect(await start(device)).toEqual({ error: 'unavailable', ok: false })
    expect(takeErrors()).toHaveLength(1)
    // The fake's own addresses are none that a page opens. Nine more tries fill the hour.
    for (let tries = 0; tries < 9; tries += 1) {
      expect(await start(device)).toEqual({ error: 'unavailable', ok: false })
    }
    expect(await start(device)).toEqual({ error: 'too-many-tries', ok: false })
    pass(61)
    await buy(device)
    expect(await start(device)).toEqual({ error: 'already-subscribed', ok: false })
    for (const refusal of [
      'already-subscribed',
      'network',
      'pending-device',
      'selling-off',
      'signed-out',
      'too-many-tries',
      'unavailable',
    ] as const) {
      expect(billingWords(`error.${refusal}`)).toMatch(/\.$/)
    }
    // Another device removed this one while its page was open.
    server.entitlements.revokeComplimentary(server.accountId())
    const id = (await devices[1]!.account.devices()) as {
      value: { current: boolean; id: string }[]
    }
    for (const one of id.value.filter(({ current }) => !current)) {
      await devices[1]!.account.removeDevice(one.id)
    }
    expect(await start(device)).toEqual({ error: 'signed-out', ok: false })
  })
})

it('writes to the owner once of someone who paid twice, who keeps the one that is left', async () => {
  const server = await sellingServer()
  const [first, second] = (await signInMany(server, 2)) as [Device, Device]
  // Both pages are open before either is paid on.
  const payments = [await openCheckout(first, 'yearly'), await openCheckout(second, 'monthly')]
  const yearly = await payments[0]!()
  expect(ownerMail(server)).toEqual([])
  const monthly = await payments[1]!()
  const twice = 'An account pays for more than one. Cancel and refund one'
  expect(takeErrors()).toEqual([twice])
  expect(ownerMail(server)).toHaveLength(1)
  const { text } = ownerMail(server)[0]!
  expect(text).toContain(yearly)
  expect(text).toContain(monthly)
  expect(text).not.toContain(EMAIL)

  // Not again for later events, nor by another process.
  await change(server, yearly, {}, 'invoice.paid')
  await server.restart()
  await change(server, monthly, {}, 'invoice.paid')
  expect(takeErrors()).toEqual([twice, twice])
  expect(ownerMail(server)).toHaveLength(1)
  const tab = await openTab(second)
  await look(first, second)
  expect(tab.billing.state.entitlement).toMatchObject({ plan: 'yearly', state: 'active' })

  await refund(server, yearly)
  await look(first, second)
  expect(tab.billing.state.entitlement).toMatchObject({ plan: 'monthly', state: 'active' })
  expect(server.stripe.subscriptions.get(yearly)?.closed).toBe(true)
  expect(server.stripe.subscriptions.get(monthly)?.closed).toBe(false)
  await change(server, monthly, {}, 'invoice.paid')
  expect(ownerMail(server)).toHaveLength(1)
  expect(await tab.addPhoto('one.jpg')).toEqual([])
})

describe('deleting the account', () => {
  it('has Stripe cancel first, and then takes the photos and Google with it', async () => {
    const { first, second, server, subscription, there } = await payingAccount({ devices: 2 })
    const layout = (await second.page()).layout
    const account = server.accountId()
    const cancel = server.stripe.cancelSubscription.bind(server.stripe)
    const then: unknown[] = []
    vi.spyOn(server.stripe, 'cancelSubscription').mockImplementation(async (id) => {
      then.push([id, server.accountId(), server.photoFiles.size, server.google.revoked.length])
      await cancel(id)
    })
    expect(await first.account.deleteAccount()).toMatchObject({ ok: true })
    expect(then).toEqual([[subscription, account, 4, 0]])
    expect(server.stripe.subscriptions.get(subscription)?.closed).toBe(true)
    expect(server.photoFiles.size).toBe(0)
    expect(server.google.revoked).toHaveLength(1)
    expect(server.google.grants.size).toBe(0)

    // The other device is signed out, with nothing of the account but its page.
    await look(first, second)
    expect(second.account.state).toMatchObject({ status: 'signed-out' })
    expect(there.photos.state.photos).toBeNull()
    expect(there.google.state.connections).toBeNull()
    for (const device of [first, second]) {
      expect(await device.storage.snapshot('local')).not.toHaveProperty('entitlement')
      expect(JSON.stringify(await device.storage.snapshot('local'))).not.toMatch(/Planning|own-/)
      expect((await device.page()).layout).toEqual(layout)
    }
    // Stripe says so too, in the end, and that brings nothing back.
    await end(server, subscription)
    expect(() => server.accountId()).toThrow()
    // The same address begins anew.
    const again = await signIn(server)
    const tab = await openTab(again)
    await look(again)
    expect(tab.billing.state.entitlement?.state).toBe('none')
    expect(tab.photos.state.photos).toEqual([])
  })

  it('deletes nothing when Stripe refuses, says so, and can be asked for again', async () => {
    const { first, here, second, server, there } = await payingAccount({ devices: 2 })
    vi.spyOn(server.stripe, 'cancelSubscription').mockRejectedValueOnce(new Error(EMAIL))
    const refused = await first.account.deleteAccount()
    expect(refused).toEqual({ error: 'billing-unavailable', ok: false })
    expect(ERROR_COPY['billing-unavailable']).toMatch(/^Your account was not deleted, because/)
    expect(takeErrors()).toEqual(['Not deleted, as Stripe did not cancel'])
    await look(first, second)
    for (const tab of [here, there]) {
      expect(tab.billing.state.capabilities?.paid).toBe(true)
      expect(photoIds(tab)).toHaveLength(2)
      expect(await tab.readEvents()).toEqual(['Planning'])
    }
    expect(server.photoFiles.size).toBe(4)
    expect(server.google.revoked).toEqual([])
    expect(await first.account.deleteAccount()).toMatchObject({ ok: true })
    expect(server.photoFiles.size).toBe(0)
  })
})

describe('the stores’ reviewers', () => {
  it('sign in with their code on any number of devices, one free and one with the plan', async () => {
    const server = await sellingServer({ reviewer: true, selling: false })
    const free = await signIn(server, REVIEWER)
    const paid = await signIn(server, PAID_REVIEWER)
    const person = await signIn(server)
    const tabs = [await openTab(free), await openTab(paid), await openTab(person)]
    const [asFree, asPaid, asPerson] = tabs as [Tab, Tab, Tab]
    await look(free, paid, person)
    // Only the person was sent an email.
    expect(server.mail.map(({ to }) => to)).toEqual([EMAIL])

    expect(asFree.billing.state).toMatchObject({
      entitlement: { state: 'none' },
      offer: { upgrade: true },
    })
    expect(asPaid.billing.state).toMatchObject({
      entitlement: { plan: 'complimentary', state: 'active' },
      offer: { manage: false, upgrade: false },
    })
    expect(asPerson.billing.state.offer.upgrade).toBe(false)

    expect(await asPaid.addPhoto('one.jpg')).toEqual([])
    await asPaid.connect()
    expect(await asPaid.readEvents()).toEqual(['Planning'])
    expect(await asFree.addPhoto('one.jpg')).toEqual(['not-paid'])
    // The free one can try the whole of it.
    await buy(free, 'monthly')
    await look(free)
    expect(await asFree.addPhoto('one.jpg')).toEqual([])
    await refund(server, server.entitlements.paidSubscriptions(server.accountId(REVIEWER))[0]!)
    await look(free)
    expect(asFree.billing.state).toMatchObject({
      capabilities: { lapsed: true },
      offer: { upgrade: true },
    })

    // They never wait: the oldest device makes way.
    const more: Device[] = []
    for (let count = 0; count < 3; count += 1) more.push(await signIn(server, REVIEWER))
    expect(more.map(({ account }) => account.state.status)).toEqual(Array(3).fill('signed-in'))
    await free.view()
    expect(free.account.state.status).toBe('signed-out')

    // Once the review is over the settings go, and with them what they gave.
    await server.restart({ reviewerCode: undefined, reviewerPaidEmail: undefined })
    await look(paid, more[0]!)
    expect(asPaid.billing.state).toMatchObject({
      capabilities: { lapsed: true },
      offer: { upgrade: false },
      preview: false,
    })
    expect(photoIds(asPaid)).toHaveLength(1)
  })
})

describe('the server is down', () => {
  it('and everything is as last known, in a new tab too, until it is up again', async () => {
    const { first, here, second, server, subscription, there } = await payingAccount({ devices: 2 })
    expect(await there.readEvents()).toEqual(['Planning'])
    const [photo] = photoIds(there) as [string]
    expect((await there.photos.thumbnail(photo))?.size).toBe(100)
    expect(await there.photos.bringPhoto(photo)).toBe('here')
    server.isUp = false
    api.isUp = false
    second.requests.length = 0
    // Longer than the plan was paid for.
    const { periodEnd } = server.stripe.subscriptions.get(subscription)!
    await change(server, subscription, { periodEnd: inDays(1) })
    pass(3 * DAY)
    for (const tab of [there, await openTab(second)]) {
      await look(second)
      expect(tab.billing.state.capabilities).toMatchObject({ paid: true })
      expect(await tab.canAdd()).toBe(true)
      expect(photoIds(tab)).toHaveLength(2)
      expect((await tab.photos.thumbnail(photo))?.size).toBe(100)
      expect((await tab.photos.photo(photo))?.size).toBe(900)
      expect(accounts(tab)).toEqual([GOOGLE_ACCOUNT])
      expect(await tab.lastEvents()).toMatchObject([{ title: 'Planning' }])
      expect(await tab.readEvents()).toBeNull()
      expect(await tab.lastEvents()).toMatchObject([{ title: 'Planning' }])
      expect(await tab.addPhoto('three.jpg')).toEqual(['network'])
    }
    expect(second.account.state.status).toBe('signed-in')
    await second.edit({ layout: quickDials(12) })
    await quiet(server)
    // A few for each time it was looked at, and none after that.
    const asked = second.requests.length
    expect(asked).toBeLessThan(50)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(second.requests).toHaveLength(asked)

    // It was replaced meanwhile, and Stripe tried again.
    await server.restart()
    server.isUp = true
    api.isUp = true
    await change(server, subscription, { periodEnd })
    await look(second, first)
    expect((await first.page()).layout).toEqual(quickDials(12))
    expect(here.billing.state.entitlement?.periodEnd).toBe(periodEnd.toISOString())
    expect(await there.readEvents()).toEqual(['Planning'])
    expect(await there.addPhoto('three.jpg')).toEqual([])
  })

  it('and misses the end of a plan, which the night makes good', async () => {
    const { first, second, server, subscription, there } = await payingAccount({ devices: 2 })
    const { subscriptions } = server.stripe
    const over = { closed: true, endedAt: new Date(), status: 'ended' as const }
    subscriptions.set(subscription, { ...subscriptions.get(subscription)!, ...over })
    pass(DAY)
    await look(first, second)
    expect(there.billing.state.capabilities?.paid).toBe(true)
    await server.night('stripe')
    await look(first, second)
    expect(there.billing.state.entitlement).toMatchObject({
      endedAt: over.endedAt.toISOString(),
      state: 'ended',
    })
  })
})

describe('versions that differ', () => {
  it('an extension from before Lander Plus goes on as it was beside a paid one', async () => {
    const server = await sellingServer()
    const older = await signIn(server, EMAIL, { isOlder: true })
    const first = await signIn(server)
    await older.edit({ layout: quickDials(8) })
    await quiet(server)
    await buy(first)
    older.requests.length = 0
    await older.view()
    // It reads the account in full once, as its tag has changed, and finds nothing for it.
    expect(older.answers.at(-1)).toContain('"entitlement"')
    await older.view()
    expect(older.answers.at(-1)).toBe('')
    expect(paths(older)).toEqual(['GET /v1/sync', 'GET /v1/sync'])
    expect(await older.storage.snapshot('local')).not.toHaveProperty('entitlement')
    expect(older.account.state.status).toBe('signed-in')

    await first.view()
    await first.edit({ background: { colour: '#1d3557', kind: 'photo', photos: 'both', v: 1 } })
    await first.edit({ layout: quickDials(11) })
    await quiet(server)
    await older.view()
    expect((await older.page()).layout).toEqual(quickDials(11))
    await older.edit({ layout: quickDials(10) })
    await quiet(server)
    await first.view()
    expect(await first.page()).toMatchObject({
      background: { photos: 'both' },
      layout: quickDials(10),
    })
    // It is let in by the plan as any other, and signed out by nobody.
    await signIn(server)
    const fourth = await signIn(server, EMAIL, { isOlder: true })
    expect(fourth.account.state.status).toBe('signed-in')
  })

  it('a server from before Lander Plus has this extension as a free one, asked no more than usual', async () => {
    const server = await sellingServer()
    server.isOlder = true
    await offer(true)
    const [first, second] = (await signInMany(server, 2)) as [Device, Device]
    await first.edit({ layout: quickDials(8) })
    const [here, there] = [await openTab(first), await openTab(second)]
    await look(first, second)
    for (const tab of [here, there]) {
      expect(tab.billing.state).toMatchObject({
        capabilities: null,
        entitlement: null,
        offer: { manage: false, upgrade: false },
      })
      expect(await tab.canAdd()).toBe(false)
      expect(photoIds(tab)).toEqual([])
      expect(tab.google.state.plan).toBeNull()
    }
    expect(await here.billing.startCheckout('yearly')).toEqual({ error: 'unavailable', ok: false })
    expect(await here.billing.openPortal()).toEqual({ error: 'unavailable', ok: false })
    expect(await here.addPhoto('one.jpg')).toEqual(['unavailable'])

    // Each time the page is looked at: the account once, and the photos while their list is shown.
    second.requests.length = 0
    for (let visits = 0; visits < 5; visits += 1) await look(second)
    expect(paths(second).filter((path) => path === 'GET /v1/sync')).toHaveLength(5)
    expect(new Set(paths(second))).toEqual(new Set(['GET /v1/photos', 'GET /v1/sync']))
    expect(second.requests).toHaveLength(10)
    expect((await second.page()).layout).toEqual(quickDials(8))

    // The server is updated.
    server.isOlder = false
    await server.restart()
    await look(first, second)
    expect(there.billing.state).toMatchObject({
      entitlement: { state: 'none' },
      offer: { upgrade: true },
    })
    await buy(first)
    await look(first, second)
    expect(there.billing.state.capabilities?.paid).toBe(true)
    expect(await accountItems(second)).toHaveProperty('layout')
  })
})
