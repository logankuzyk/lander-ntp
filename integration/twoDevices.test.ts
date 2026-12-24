import { describe, expect, it } from 'vitest'

import { exampleLayout } from '../src/layout/fixtures.js'
import type { StoredLayout } from '../src/layout/slots/types.js'
import { DEFAULT_SETTINGS } from '../src/settings/schema.js'
import { SYNC_LAYOUT } from '../src/sync/shapes/fixtures.js'
import { accountItems, makeDevice, makeServer, puts, quiet } from './devices.js'
import { FakeBrowserSync } from './fakeStorage.js'

const layoutValue = (type: 'clock' | 'weather' = 'clock'): StoredLayout => {
  const layout = exampleLayout()
  return { ...layout, widgets: layout.widgets.filter((widget) => widget.type === type) }
}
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
