import { describe, expect, it } from 'vitest'

import { exampleLayout } from '../src/layout/fixtures.js'
import type { StoredLayout } from '../src/layout/slots/types.js'
import { DEFAULT_SETTINGS } from '../src/settings/schema.js'
import { createSettingsItem } from '../src/settings/storage.js'
import { LARGE_SIZE, SMALL_SIZE } from '../src/settings/widgetSize.js'
import { SYNC_LAYOUT } from '../src/sync/shapes/fixtures.js'
import {
  accountIcons,
  accountItems,
  dials,
  makeDevice,
  makeServer,
  pass,
  picture,
  puts,
  quiet,
} from './devices.js'
import { FakeBrowserSync } from './fakeStorage.js'

const layoutValue = (type: 'clock' | 'weather' = 'clock'): StoredLayout => {
  const layout = exampleLayout()
  return { ...layout, widgets: layout.widgets.filter((widget) => widget.type === type) }
}
const COLOUR = { colour: '#1d3557', favouritesOnly: false, kind: 'colour', v: 1 }
const FAVOURITES = { ids: ['b', 'a'], v: 1 }
const DIM_OFF = { ...DEFAULT_SETTINGS, dim: false }

describe('two devices with one account', () => {
  it('shows an edit made on either one on the other, with everything unknown in it', async () => {
    const server = await makeServer()
    const first = makeDevice(server)
    const second = makeDevice(server)
    await first.edit({ layout: SYNC_LAYOUT })
    await first.signIn()
    await second.signIn()
    expect(await second.page()).toMatchObject({ layout: SYNC_LAYOUT })

    const later = { ...SYNC_LAYOUT, widgets: SYNC_LAYOUT.widgets.slice(0, 2) }
    await second.edit({ layout: later })
    await quiet(server)
    await first.view()
    expect((await first.page()).layout).toEqual(later)

    const settings = { ...DIM_OFF, future: { kept: true } }
    await first.edit({ settings })
    await quiet(server)
    await second.view()
    expect(await second.page()).toEqual({ layout: later, settings })

    // Nothing pulled was sent back.
    expect(puts(first)).toEqual(['/v1/sync/layout', '/v1/sync/settings'])
    expect(puts(second)).toEqual(['/v1/sync/layout'])
  })

  it('keeps the page Size through account sync in both directions', async () => {
    const server = await makeServer()
    const [first, second] = [makeDevice(server), makeDevice(server)]
    const firstSettings = createSettingsItem(first.storage)
    const secondSettings = createSettingsItem(second.storage)
    const olderSettings = { ...DIM_OFF, future: { kept: true } }
    await first.edit({ settings: olderSettings })
    await first.signIn()
    await second.signIn()
    expect(await secondSettings.getValue()).toEqual(olderSettings)

    const large = { ...(await firstSettings.getValue()), widgetSize: LARGE_SIZE }
    await first.edit({ settings: large })
    await quiet(server)
    expect(await accountItems(first)).toEqual({ settings: large })
    await second.view()
    expect(await secondSettings.getValue()).toEqual(large)

    const small = { ...(await secondSettings.getValue()), widgetSize: SMALL_SIZE }
    await second.edit({ settings: small })
    await quiet(server)
    expect(await accountItems(second)).toEqual({ settings: small })
    await first.view()
    expect(await firstSettings.getValue()).toEqual(small)
    expect(puts(first)).toEqual(['/v1/sync/settings', '/v1/sync/settings'])
    expect(puts(second)).toEqual(['/v1/sync/settings'])
  })

  it.each([
    ['background', COLOUR, { ...COLOUR, future: { kept: true }, kind: 'photo' }],
    ['favourites', FAVOURITES, { future: { kept: true }, ids: ['b'], v: 1 }],
  ])('shows the %s changed on either one on the other', async (name, one, later) => {
    const server = await makeServer()
    const [first, second] = [makeDevice(server), makeDevice(server)]
    await first.signIn()
    await second.signIn()
    await first.edit({ [name]: one })
    await quiet(server)
    await second.view()
    expect(await second.page()).toEqual({ [name]: one })
    await second.edit({ [name]: later })
    await quiet(server)
    await first.view()
    expect(await first.page()).toEqual({ [name]: later })
    expect(puts(first)).toEqual([`/v1/sync/${name}`])
    expect(puts(second)).toEqual([`/v1/sync/${name}`])
  })

  it('takes favourites as they were saved last, so one that was removed does not come back', async () => {
    const server = await makeServer()
    const [first, second] = [makeDevice(server), makeDevice(server)]
    await first.edit({ favourites: FAVOURITES })
    await first.signIn()
    await second.signIn()
    await first.edit({ favourites: { ids: ['a'], v: 1 } })
    await quiet(server)
    await second.edit({ favourites: { ids: ['c', 'b', 'a'], v: 1 } })
    await quiet(server)
    await first.view()
    expect((await first.page()).favourites).toEqual({ ids: ['c', 'b', 'a'], v: 1 })
    await first.edit({ favourites: { ids: ['a'], v: 1 } })
    await quiet(server)
    await second.view()
    expect((await second.page()).favourites).toEqual({ ids: ['a'], v: 1 })
  })

  it('keeps every onboarding id that either has seen, edited on both at once', async () => {
    const server = await makeServer()
    const first = makeDevice(server)
    const second = makeDevice(server)
    await first.signIn()
    await second.signIn()
    await first.edit({ onboarding: { dismissed: ['a'], welcomed: true } })
    await second.edit({ onboarding: { dismissed: ['b'], welcomed: false } })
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
    const browserSync = new FakeBrowserSync()
    const areas = [browserSync.join(), browserSync.join()]
    const first = makeDevice(server, areas[0])
    const second = makeDevice(server, areas[1])
    await first.signIn()
    await second.signIn()

    await first.edit({ layout: layoutValue() })
    await first.edit({ layout: layoutValue('weather') })
    await quiet(server)
    // What browser sync brings the second is offered once, and is the account's already.
    for (const area of areas) area.deliver()
    await quiet(server)
    expect(puts(second)).toHaveLength(1)
    const settledAt = server.requests.length
    for (const device of [first, second, first, second]) {
      for (const area of areas) area.deliver()
      await device.view()
    }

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
      account: { settings: DIM_OFF },
      browser: { settings: { ...DIM_OFF, widgetSize: 1 } },
      ends: { settings: { ...DIM_OFF, widgetSize: 1 } },
      when: 'both pages are Medium and only one stores a Size',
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
      await first.edit({ ...account, onboarding: { dismissed: ['there'], welcomed: true } })
      await first.signIn()

      const second = makeDevice(server)
      await second.edit({ ...browser, onboarding: { dismissed: ['here'], welcomed: false } })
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

  it.each(['account', 'browser'] as const)(
    'brings the icons and all else of the %s’s page, by choice, with 8 icons on each side',
    async (choice) => {
      const server = await makeServer()
      const [first, second] = [makeDevice(server), makeDevice(server)]
      const pages = []
      for (const [device, name] of [
        [first, 'there'],
        [second, 'here'],
      ] as const) {
        const ids = []
        for (let count = 0; count < 8; count += 1) {
          ids.push(await device.icons.save(picture(`${name} ${count}`)))
        }
        const page = {
          background: { ...COLOUR, colour: name === 'here' ? '#f4a261' : '#2a9d8f' },
          favourites: { ids: [name], v: 1 },
          layout: dials(...ids),
          settings: { ...DIM_OFF, font: name },
        }
        await device.edit(page)
        pages.push({ icons: await device.icons.all(), page })
        await device.signIn()
      }
      expect(second.sync.status.needsChoice).toBe(true)
      expect(puts(second)).toEqual([])
      await second.sync.choose(choice)
      await quiet(server)
      await first.view()

      const kept = pages[choice === 'account' ? 0 : 1]!
      expect(await accountItems(second)).toEqual(kept.page)
      for (const device of [first, second]) {
        expect(await device.page()).toEqual(kept.page)
        expect(await device.icons.all()).toMatchObject(kept.icons)
        expect(device.sync.status.lastSyncedAt).not.toBeNull()
      }
    },
  )

  it('waits as a fourth device, and syncs once the picker frees a place', async () => {
    const server = await makeServer()
    const first = makeDevice(server)
    await first.edit({ layout: layoutValue() })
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
    await first.edit({ layout: layoutValue('weather') })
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
    await first.edit({ layout: layoutValue() })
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
    await first.edit({ layout: layoutValue('weather') })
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
    await first.edit({ layout: layoutValue() })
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
    await first.edit({ layout: layoutValue() })
    await quiet(server)
    expect(await accountItems(first)).toEqual({})
    first.open()
    await quiet(server)
    expect(await accountItems(first)).toEqual({ layout: layoutValue() })
  })
})

describe('an uploaded icon', () => {
  const pair = async () => {
    const server = await makeServer()
    const [first, second] = [makeDevice(server), makeDevice(server)]
    await first.signIn()
    await second.signIn()
    return { first, second, server }
  }

  it('comes with its Quick dial, is replaced, and goes', async () => {
    const { first, second, server } = await pair()
    const one = await first.icons.save(picture('one'))
    await first.edit({ layout: dials(one) })
    await quiet(server)
    await second.view()
    expect((await second.page()).layout).toEqual(dials(one))
    expect(await second.icons.all()).toEqual({ [one]: picture('one') })
    expect(puts(first)).toEqual([`/v1/sync/icon:${one}`, '/v1/sync/layout'])
    expect(puts(second)).toEqual([])

    // On the other device, as `IconControl` does it.
    const two = await second.icons.save(picture('two'))
    await second.edit({ layout: dials(two) })
    await second.icons.release(one)
    // Until the change is sent, the account's Layout may still take its place.
    expect(Object.keys(await second.icons.all()).sort()).toEqual([one, two].sort())
    await quiet(server)
    await second.view()
    expect(await second.icons.all()).toEqual({ [two]: picture('two') })
    await first.view()
    expect(await first.icons.all()).toMatchObject({ [two]: picture('two') })
    expect((await first.page()).layout).toEqual(dials(two))

    await first.edit({ layout: dials() })
    await quiet(server)
    await first.icons.release(two)
    await second.view()
    pass(25 * 60)
    for (const device of [first, second]) {
      await device.view()
      await device.view()
      expect(await device.icons.all()).toEqual({})
      expect((await device.page()).layout).toEqual(dials())
    }
    // Both are still there for a device that has been away for less than a week.
    expect(await accountIcons(first)).toEqual([`icon:${one}`, `icon:${two}`])
    pass(7 * 24 * 60)
    await first.edit({ layout: { ...dials(), later: true } })
    await quiet(server)
    expect(await accountIcons(first)).toEqual([])
  })

  it('comes after its Layout when the account gets it later', async () => {
    const { first, second, server } = await pair()
    // The first got the Layout by browser sync, and the icon not yet.
    await first.arrive({ layout: dials('late0000') })
    await quiet(server)
    await second.view()
    expect((await second.page()).layout).toEqual(dials('late0000'))
    expect(await second.icons.all()).toEqual({})

    await first.arrive({ 'icon:late0000': { data: picture('late'), v: 1 } })
    await first.view()
    await second.view()
    expect(await second.icons.all()).toEqual({ late0000: picture('late') })
    expect(second.sync.status.lastSyncedAt).not.toBeNull()
  })

  it('goes nowhere before the Layout that names it', async () => {
    const { first, second, server } = await pair()
    await first.arrive({ 'icon:early000': { data: picture('early'), v: 1 } })
    await first.view()
    await quiet(server)
    expect(await accountIcons(first)).toEqual([])
    await first.arrive({ layout: dials('early000') })
    await quiet(server)
    await second.view()
    expect(await second.icons.all()).toEqual({ early000: picture('early') })
  })

  it('is sent again with a Layout that comes back after the account let it go', async () => {
    const { first, second, server } = await pair()
    const one = await first.icons.save(picture('one'))
    await first.edit({ layout: dials(one) })
    await quiet(server)
    await second.view()
    second.stop()
    await second.edit({ layout: { ...dials(one), offline: true } })
    await first.edit({ layout: dials() })
    await quiet(server)
    pass(8 * 24 * 60)
    await first.edit({ layout: { ...dials(), later: true } })
    await quiet(server)
    expect(await accountIcons(first)).toEqual([])

    await second.view()
    expect(await accountIcons(first)).toEqual([`icon:${one}`])
    await first.view()
    expect((await first.page()).layout).toEqual({ ...dials(one), offline: true })
    expect(await first.icons.all()).toEqual({ [one]: picture('one') })
  })

  it('stays on the page at a sign-out, and at the end of the account', async () => {
    const { first, second, server } = await pair()
    const one = await first.icons.save(picture('one'))
    await first.edit({ background: COLOUR, favourites: FAVOURITES, layout: dials(one) })
    await quiet(server)
    await second.view()
    const page = { background: COLOUR, favourites: FAVOURITES, layout: dials(one) }
    await second.account.signOut()
    await expect(first.account.deleteAccount()).resolves.toMatchObject({ ok: true })
    for (const device of [first, second]) {
      await device.view()
      expect(await device.page()).toEqual(page)
      expect(await device.icons.all()).toEqual({ [one]: picture('one') })
    }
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
    await device.edit({ layout: { ...layoutValue(), padding: 'x'.repeat(9000) } })
    await quiet(server)
    await device.view()
    await device.view()
    expect(puts(device)).toHaveLength(1)
    await device.edit({ layout: layoutValue() })
    await quiet(server)
    expect(await accountItems(device)).toEqual({ layout: layoutValue() })
  })

  it('takes a newer Layout from the account and never sends an older one over it', async () => {
    const server = await makeServer()
    const newerDevice = makeDevice(server)
    const device = makeDevice(server)
    await device.edit({ layout: layoutValue() })
    await device.signIn()
    await newerDevice.signIn()
    const session = await newerDevice.account.session()
    const newer = { future: true, v: 3, widgets: [] }
    await newerDevice.account.send(session?.token, '/v1/sync/layout', {
      body: JSON.stringify({ value: newer }),
      method: 'PUT',
    })
    await device.edit({ layout: layoutValue('weather') })
    await quiet(server)
    await device.view()

    expect(await device.page()).toEqual({ layout: newer })
    expect(await accountItems(device)).toEqual({ layout: newer })
  })
})
