import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { browser } from 'wxt/browser'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { AccountClient } from '@/account/account'
import { favouritesItem } from '@/backdrop/favourites'
import { backgroundItem, DEFAULT_BACKGROUND } from '@/backdrop/storage'
import { exampleLayout } from '@/layout/fixtures'
import { layoutItem } from '@/layout/storage'
import { iconItem, saveIcon } from '@/quickDial/iconStorage'
import { releaseIcon } from '@/quickDial/unusedIcons'
import { DEFAULT_SETTINGS } from '@/settings/schema'
import { settingsItem } from '@/settings/storage'
import { exclusively } from '@/storage/guard'
import { fakeAccountServer } from '@/test/accountServer'

import { SYNC_NOW_EVERY_MS, SyncClient } from './client'
import { contentHash, type Edit } from './edits'
import { syncedItems } from './items'
import { contents } from './planning'
import { content } from './shapes'
import { SYNC_LAYOUT } from './shapes/fixtures'
import type { SyncRecord } from './state'

const EMAIL = 'person@example.com'
const SECOND = 1000
const MINUTE = 60 * SECOND

const OTHER_LAYOUT = exampleLayout()
const DIM_OFF = { ...DEFAULT_SETTINGS, dim: false }
const HERE = { dismissed: ['here'], welcomed: false }
const THERE = { dismissed: ['there'], welcomed: true }

let server: ReturnType<typeof fakeAccountServer>
let tabs: { stop: () => void }[]
let lockTail: Promise<unknown>

/** One lock for every tab, as Web Locks are. */
const lock = <T>(run: () => Promise<T>): Promise<T> => {
  const mine = lockTail.then(run)
  lockTail = mine.catch(() => {})
  return mine
}

/** Lets every request and write that needs no waiting for finish. */
const flush = () => vi.advanceTimersByTimeAsync(1)
/** Waits until a change has been left alone for long enough to be sent, and is. */
const settle = () => vi.advanceTimersByTimeAsync(1001)

/** Opens a new tab of this browser: its own account and sync clients over the browser's storage. */
async function openTab(options: Partial<ConstructorParameters<typeof SyncClient>[0]> = {}) {
  let page = { back: () => {}, leave: () => {} }
  const account = new AccountClient({ fetch: (...args) => server.fetch(...args) })
  const sync = new SyncClient({
    ...options,
    account,
    lock,
    page: (on) => {
      page = on
      return () => {
        page = { back: () => {}, leave: () => {} }
      }
    },
  })
  const stop = sync.start()
  tabs.push({ stop })
  await flush()
  return {
    account,
    /** Comes back into view. */
    comeBack: async () => {
      page.back()
      await flush()
    },
    leave: async () => {
      page.leave()
      await flush()
    },
    stop,
    sync,
  }
}

const signIn = (token = 'token') =>
  fakeBrowser.storage.local.set({ account: { email: EMAIL, token } })
const signOut = () => fakeBrowser.storage.local.remove('account')
const synced = async () => await fakeBrowser.storage.sync.get(null)
const save = (items: Record<string, unknown>) => fakeBrowser.storage.sync.set(items)
const gets = () => server.of('GET', '/v1/sync')
const puts = (name = '') => server.of('PUT', `/v1/sync/${name}`)
const sent = (name: string) => puts(name).map(({ body }) => (body as { value: unknown }).value)

/** A browser that has been through its first sign-in with these items on both sides. */
async function syncedTab(items: Record<string, unknown> = { layout: SYNC_LAYOUT }) {
  await save(items)
  for (const [name, value] of Object.entries(items)) server.put(name, value)
  await signIn()
  const tab = await openTab()
  expect(puts()).toEqual([])
  server.requests.length = 0
  await vi.advanceTimersByTimeAsync(MINUTE)
  return tab
}

const down = () => {
  server.answer = () => {
    throw new TypeError('Failed to fetch')
  }
}
const up = () => {
  server.answer = undefined
}

beforeEach(() => {
  vi.useFakeTimers()
  // The browser's works on another thread, which the fake timers do not wait for.
  vi.spyOn(crypto.subtle, 'digest').mockImplementation(
    async (_name, data) =>
      Uint8Array.from(
        createHash('sha256')
          .update(data as Uint8Array)
          .digest(),
      ).buffer,
  )
  vi.setSystemTime(new Date('2026-12-23T12:00:00Z'))
  server = fakeAccountServer()
  tabs = []
  lockTail = Promise.resolve()
})

afterEach(() => {
  for (const { stop } of tabs) stop()
  expect(vi.getTimerCount()).toBe(0)
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('with nobody signed in', () => {
  it('makes no request and no write, on opening, on a change and on coming back', async () => {
    await save({ layout: SYNC_LAYOUT })
    const local = vi.spyOn(fakeBrowser.storage.local, 'set')
    const tab = await openTab()
    await layoutItem.setValue(await layoutItem.getValue())
    await settingsItem.setValue(DIM_OFF)
    await tab.comeBack()
    await vi.advanceTimersByTimeAsync(60 * MINUTE)

    expect(server.requests).toEqual([])
    expect(local).not.toHaveBeenCalled()
    expect(await fakeBrowser.storage.local.get(null)).toEqual({})
    expect(tab.sync.status).toEqual({ lastSyncedAt: null, needsChoice: false, syncing: false })
  })
})

describe('the first sign-in', () => {
  const MERGED_HERE = { dismissed: ['here', 'there'], welcomed: true }
  const MERGED_THERE = { dismissed: ['there', 'here'], welcomed: true }

  it.each([
    {
      account: {},
      browserHas: {},
      ends: {},
      name: 'neither side is arranged',
      onboarding: MERGED_HERE,
    },
    {
      account: { settings: DEFAULT_SETTINGS },
      browserHas: { settings: DEFAULT_SETTINGS },
      ends: { settings: DEFAULT_SETTINGS },
      name: 'both have the settings as they come',
      onboarding: MERGED_HERE,
    },
    {
      account: {},
      browserHas: { layout: SYNC_LAYOUT, settings: DIM_OFF },
      ends: { layout: SYNC_LAYOUT, settings: DIM_OFF },
      name: 'only this browser is arranged',
      onboarding: MERGED_HERE,
    },
    {
      account: { layout: SYNC_LAYOUT, settings: DIM_OFF },
      browserHas: { settings: DEFAULT_SETTINGS },
      ends: { layout: SYNC_LAYOUT, settings: DIM_OFF },
      name: 'only the account is arranged',
      onboarding: MERGED_THERE,
    },
    {
      account: { layout: SYNC_LAYOUT },
      browserHas: { layout: SYNC_LAYOUT },
      ends: { layout: SYNC_LAYOUT },
      name: 'both sides hold the same page',
      onboarding: MERGED_HERE,
    },
  ])(
    'asks nothing and leaves both sides alike when $name',
    async ({ account, browserHas, ends, onboarding }) => {
      await save({ ...browserHas, onboarding: HERE })
      for (const [name, value] of Object.entries({ ...account, onboarding: THERE })) {
        server.put(name, value)
      }
      await signIn()
      const { sync } = await openTab()

      expect(await synced()).toEqual({ ...ends, onboarding })
      expect(
        Object.fromEntries(Object.entries(server.items).map(([name, item]) => [name, item?.value])),
      ).toEqual({ ...ends, onboarding })
      expect(sync.status).toEqual({
        lastSyncedAt: Date.now() - 1,
        needsChoice: false,
        syncing: false,
      })
    },
  )

  const both = async () => {
    await save({ layout: SYNC_LAYOUT, onboarding: HERE })
    server.put('layout', OTHER_LAYOUT)
    server.put('settings', DIM_OFF)
    server.put('onboarding', THERE)
    await signIn()
    return openTab()
  }

  it('asks when both are arranged and differ, and writes nothing on either side until then', async () => {
    const { comeBack, sync } = await both()
    const before = await synced()
    expect(sync.status.needsChoice).toBe(true)

    await save({ layout: { ...SYNC_LAYOUT, widgets: [] } })
    await vi.advanceTimersByTimeAsync(MINUTE)
    await comeBack()

    expect(sync.status.needsChoice).toBe(true)
    expect(await synced()).toEqual({ ...before, layout: { ...SYNC_LAYOUT, widgets: [] } })
    expect(puts()).toEqual([])
  })

  it('keeps the question for a new tab, and takes it down in every tab once it is answered', async () => {
    const first = await both()
    const second = await openTab()
    expect(second.sync.status.needsChoice).toBe(true)

    await second.sync.choose('account')
    await settle()

    expect(first.sync.status.needsChoice).toBe(false)
    expect(second.sync.status.needsChoice).toBe(false)
  })

  it('takes every item from the account when that is chosen, with onboarding merged', async () => {
    const { sync } = await both()
    await sync.choose('account')
    await settle()

    expect(await synced()).toEqual({
      layout: OTHER_LAYOUT,
      onboarding: MERGED_THERE,
      settings: DIM_OFF,
    })
    expect(puts('layout')).toEqual([])
    expect(puts('settings')).toEqual([])
    expect(server.items.onboarding?.value).toEqual(MERGED_THERE)
  })

  it('sends every item to the account when this browser’s is chosen, with onboarding merged', async () => {
    const { sync } = await both()
    await sync.choose('browser')
    await settle()

    expect(await synced()).toEqual({ layout: SYNC_LAYOUT, onboarding: MERGED_HERE })
    expect(server.items.layout?.value).toEqual(SYNC_LAYOUT)
    // This browser draws the settings as they come, so the account's are not left in their place.
    expect(server.items.settings?.value).toEqual(DEFAULT_SETTINGS)
    expect(server.items.onboarding?.value).toEqual(MERGED_HERE)
  })

  it('takes this browser’s Layout away when the chosen account has none', async () => {
    await save({ layout: SYNC_LAYOUT })
    server.put('settings', DIM_OFF)
    await signIn()
    const { sync } = await openTab()
    await sync.choose('account')
    await settle()

    expect(await synced()).toEqual({ settings: DIM_OFF })
    expect(puts()).toEqual([])
  })

  it('uploads the Layout worked out from the settings when that page is kept, and stores none', async () => {
    await save({ settings: DIM_OFF })
    server.put('layout', SYNC_LAYOUT)
    await signIn()
    const { sync } = await openTab()
    await sync.choose('browser')
    await settle()

    expect(server.items.layout?.value).toMatchObject({
      v: 2,
      widgets: [{ slot: 'middle-centre', type: 'clock' }],
    })
    expect(server.items.settings?.value).toEqual(DIM_OFF)
    expect(await synced()).toEqual({ settings: DIM_OFF })
  })

  it.each(['account', 'browser'] as const)(
    'goes by what is stored on both sides when %s is chosen, not when it was asked',
    async (choice) => {
      const { sync } = await both()
      const mine = { ...SYNC_LAYOUT, widgets: SYNC_LAYOUT.widgets.slice(0, 1) }
      const theirs = { ...OTHER_LAYOUT, widgets: [] }
      await save({ layout: mine })
      server.put('layout', theirs)

      await sync.choose(choice)
      await settle()

      const kept = choice === 'account' ? theirs : mine
      expect((await synced()).layout).toEqual(kept)
      expect(server.items.layout?.value).toEqual(kept)
    },
  )

  it('asks nothing more once the two sides have become equal', async () => {
    await save({ layout: SYNC_LAYOUT })
    server.put('layout', OTHER_LAYOUT)
    await signIn()
    const { comeBack, sync } = await openTab()
    expect(sync.status.needsChoice).toBe(true)

    await save({ layout: OTHER_LAYOUT })
    await vi.advanceTimersByTimeAsync(MINUTE)
    await comeBack()

    expect(sync.status.needsChoice).toBe(false)
    expect(puts()).toEqual([])
  })

  it('does not empty this page for an account that has since lost its own', async () => {
    const { sync } = await both()
    for (const name of Object.keys(server.items)) delete server.items[name]
    server.rev += 1
    await sync.choose('account')
    await settle()

    expect((await synced()).layout).toEqual(SYNC_LAYOUT)
    expect(server.items.layout?.value).toEqual(SYNC_LAYOUT)
  })

  it('leaves the question up when the server cannot be reached to answer it', async () => {
    const { sync } = await both()
    const before = await synced()
    down()
    await sync.choose('browser')
    await settle()

    expect(sync.status).toMatchObject({ needsChoice: true, syncing: false })
    expect(await synced()).toEqual(before)
  })

  it('downloads a Layout in cells unchanged, and the page reads it', async () => {
    const cells = {
      future: true,
      v: 1,
      widgets: [{ col: 5, h: 2, id: 'clock', options: {}, row: 4, type: 'clock', w: 4 }],
    }
    server.put('layout', cells)
    await signIn()
    await openTab()

    expect(await synced()).toEqual({ layout: cells })
    expect(await layoutItem.read()).toMatchObject({ newer: false })
  })

  it('happens again for another account, and not for the same one', async () => {
    await syncedTab()
    await signOut()
    await settle()
    await save({ layout: OTHER_LAYOUT })
    await signIn('second')
    await settle()
    expect(tabs).toHaveLength(1)
    expect(server.items.layout?.value).toEqual(OTHER_LAYOUT)

    server.put('layout', SYNC_LAYOUT)
    await fakeBrowser.storage.local.set({ account: { email: 'other@example.com', token: 'third' } })
    await settle()
    const other = await openTab()
    expect(other.sync.status.needsChoice).toBe(true)
  })
})

describe('reading', () => {
  it('applies a change from the account and does not send it back', async () => {
    const { comeBack } = await syncedTab({ layout: SYNC_LAYOUT, settings: DEFAULT_SETTINGS })
    server.put('layout', OTHER_LAYOUT)
    await comeBack()

    expect((await synced()).layout).toEqual(OTHER_LAYOUT)
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(puts()).toEqual([])
  })

  it('asks for the document only if it has changed', async () => {
    const { comeBack } = await syncedTab()
    await comeBack()
    expect(gets()[0]?.headers.get('if-none-match')).toBe('"one.1"')
  })

  it('reads once for twenty tabs opened in a minute', async () => {
    await syncedTab()
    await Promise.all(Array.from({ length: 20 }, openTab))
    expect(gets()).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(29 * SECOND)
    await openTab()
    expect(gets()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(SECOND)
    await openTab()
    expect(gets()).toHaveLength(2)
  })

  it('reads once when a tab comes back into view, and not again at once', async () => {
    const { comeBack } = await syncedTab()
    await comeBack()
    await comeBack()
    expect(gets()).toHaveLength(1)
  })

  describe('asked for by the person', () => {
    it('reads at once, however lately it did, and takes what is there', async () => {
      const { sync } = await syncedTab()
      expect(await sync.syncNow()).toBe('synced')
      const before = gets().length
      await vi.advanceTimersByTimeAsync(SYNC_NOW_EVERY_MS)

      server.put('layout', OTHER_LAYOUT)
      expect(await sync.syncNow()).toBe('synced')
      expect(gets()).toHaveLength(before + 1)
      expect((await synced()).layout).toEqual(OTHER_LAYOUT)
    })

    it('answers for itself, and not for a pass that was running as it was asked', async () => {
      const { comeBack, sync } = await syncedTab()
      let isFirst = true
      server.answer = async () => {
        if (!isFirst) throw new TypeError('Failed to fetch')
        isFirst = false
        await new Promise((resolve) => setTimeout(resolve, 1000))
        return undefined
      }
      await comeBack()
      const asked = sync.syncNow()
      await vi.advanceTimersByTimeAsync(1000)
      expect(await asked).toBe('failed')
    })

    it('gives one answer to all who ask while it is slow', async () => {
      const { sync } = await syncedTab()
      server.answer = () => new Promise((resolve) => setTimeout(() => resolve(undefined), 15_000))
      const first = sync.syncNow()
      await vi.advanceTimersByTimeAsync(SYNC_NOW_EVERY_MS + 1000)
      const second = sync.syncNow()
      await vi.advanceTimersByTimeAsync(4000)
      down()
      expect(await Promise.all([first, second])).toEqual(['synced', 'synced'])
      expect(gets()).toHaveLength(1)
    })

    it('makes no request when it is asked for again too soon', async () => {
      const { sync } = await syncedTab()
      await sync.syncNow()
      const before = server.requests.length
      await vi.advanceTimersByTimeAsync(SYNC_NOW_EVERY_MS - 1)

      expect(await sync.syncNow()).toBe('too-soon')
      expect(server.requests).toHaveLength(before)
    })

    it('says when the server cannot be reached', async () => {
      const { sync } = await syncedTab()
      down()
      expect(await sync.syncNow()).toBe('failed')
    })

    it('says so as well after the clock was moved back', async () => {
      const { sync } = await syncedTab()
      vi.setSystemTime(Date.now() - 60 * MINUTE)
      down()
      expect(await sync.syncNow()).toBe('failed')
    })

    it('does not make the passes after it read early', async () => {
      const { comeBack, sync } = await syncedTab()
      await sync.syncNow()
      const before = gets().length
      await comeBack()
      expect(gets()).toHaveLength(before)
    })
  })

  it('reads again at once when the clock was moved back', async () => {
    const { comeBack } = await syncedTab()
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
    await comeBack()
    expect(gets()).toHaveLength(1)
  })

  it('leaves an item it does not know, and an answer it cannot read, alone', async () => {
    const { comeBack } = await syncedTab()
    server.put('made-up', { kind: 'colour' })
    await comeBack()
    expect(Object.keys(await synced())).toEqual(['layout'])

    await vi.advanceTimersByTimeAsync(MINUTE)
    server.answer = ({ method }) => (method === 'GET' ? new Response('{"items":[]}') : undefined)
    await comeBack()
    expect(await synced()).toEqual({ layout: SYNC_LAYOUT })
    up()
  })

  it('reads the change again when the browser would not store it', async () => {
    const { comeBack } = await syncedTab()
    server.put('layout', OTHER_LAYOUT)
    const set = vi
      .spyOn(fakeBrowser.storage.sync, 'set')
      .mockRejectedValueOnce(new Error('MAX_WRITE_OPERATIONS_PER_MINUTE'))
    await comeBack()
    expect((await synced()).layout).toEqual(SYNC_LAYOUT)
    expect(puts()).toEqual([])

    set.mockRestore()
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect((await synced()).layout).toEqual(OTHER_LAYOUT)
    expect(puts()).toEqual([])
  })
})

describe('sending', () => {
  it('sends only the first and the latest of ten quick edits', async () => {
    await syncedTab()
    const edit = (count: number) => ({ ...SYNC_LAYOUT, edit: count })
    for (let count = 1; count <= 10; count += 1) await save({ layout: edit(count) })
    await settle()

    expect(sent('layout').at(-1)).toEqual(edit(10))
    expect(puts('layout').length).toBeLessThanOrEqual(2)
  })

  it('has one request in flight, with only the latest value waiting behind it', async () => {
    await syncedTab()
    let release = () => {}
    server.answer = () =>
      new Promise((resolve) => {
        release = () => resolve(undefined)
      })
    await save({ layout: { ...SYNC_LAYOUT, edit: 1 } })
    await settle()
    for (let count = 2; count <= 9; count += 1) await save({ layout: { ...SYNC_LAYOUT, count } })
    await settle()
    expect(puts()).toHaveLength(1)

    up()
    release()
    await settle()
    expect(sent('layout')).toEqual([
      { ...SYNC_LAYOUT, edit: 1 },
      { ...SYNC_LAYOUT, count: 9 },
    ])
  })

  it('sends a change from another tab once, however many tabs are open', async () => {
    await syncedTab()
    await openTab()
    await openTab()
    await save({ layout: OTHER_LAYOUT })
    await settle()
    expect(sent('layout')).toEqual([OTHER_LAYOUT])
  })

  it('sends the raw stored value, so unknown data and a missing version travel as they are', async () => {
    await syncedTab({ settings: DEFAULT_SETTINGS })
    const stored: Record<string, unknown> = { ...DIM_OFF, future: { kept: true } }
    delete stored.v
    await save({ settings: stored })
    await settle()
    expect(sent('settings')).toEqual([stored])
  })

  it('does not send a save that changed nothing but the order of its keys', async () => {
    await syncedTab()
    await save({ layout: Object.fromEntries(Object.entries(SYNC_LAYOUT).reverse()) })
    await settle()
    expect(puts()).toEqual([])
  })

  it('reads before it sends onboarding, so an id the account gained meanwhile stays', async () => {
    await syncedTab({ onboarding: { dismissed: [], welcomed: true } })
    server.put('onboarding', { dismissed: ['there'], welcomed: true })
    await save({ onboarding: { dismissed: ['here'], welcomed: true } })
    await settle()

    const merged = { dismissed: ['here', 'there'], welcomed: true }
    expect(server.items.onboarding?.value).toEqual(merged)
    expect((await synced()).onboarding).toEqual(merged)
  })

  it('holds onboarding back while the account cannot be read, and sends the rest', async () => {
    await syncedTab({ layout: SYNC_LAYOUT, onboarding: { dismissed: [], welcomed: true } })
    server.put('onboarding', { dismissed: ['there'], welcomed: true })
    server.answer = ({ method }) =>
      method === 'GET' ? new Response(null, { status: 503 }) : undefined
    await save({ onboarding: { dismissed: ['here'], welcomed: true } })
    await settle()
    await save({ layout: OTHER_LAYOUT })
    await settle()
    expect(sent('')).toEqual([OTHER_LAYOUT])

    up()
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(server.items.onboarding?.value).toEqual({
      dismissed: ['here', 'there'],
      welcomed: true,
    })
  })

  it('does not send a Layout that was taken out of the browser, and takes the next one', async () => {
    const { comeBack } = await syncedTab()
    await fakeBrowser.storage.sync.remove('layout')
    await vi.advanceTimersByTimeAsync(MINUTE)
    await comeBack()
    expect(await synced()).toEqual({})
    expect(puts()).toEqual([])

    server.put('layout', OTHER_LAYOUT)
    await vi.advanceTimersByTimeAsync(MINUTE)
    await comeBack()
    expect((await synced()).layout).toEqual(OTHER_LAYOUT)
  })
})

describe('changes made while apart', () => {
  it('sends a change made in a closed tab’s last moment when the next one opens', async () => {
    const { stop } = await syncedTab()
    stop()
    await save({ layout: OTHER_LAYOUT })
    await settle()
    expect(puts()).toEqual([])

    await openTab()
    expect(sent('layout')).toEqual([OTHER_LAYOUT])
  })

  it('sends this browser’s when both sides changed, merges onboarding and takes the rest', async () => {
    const { stop } = await syncedTab({
      layout: SYNC_LAYOUT,
      onboarding: { dismissed: [], welcomed: true },
      settings: DEFAULT_SETTINGS,
    })
    stop()
    const mine = { ...SYNC_LAYOUT, widgets: [] }
    await save({ layout: mine, onboarding: { dismissed: ['here'], welcomed: true } })
    server.put('layout', OTHER_LAYOUT)
    server.put('onboarding', { dismissed: ['there'], welcomed: true })
    server.put('settings', DIM_OFF)

    await openTab()

    const ends = {
      layout: mine,
      onboarding: { dismissed: ['here', 'there'], welcomed: true },
      settings: DIM_OFF,
    }
    expect(await synced()).toEqual(ends)
    expect(puts('settings')).toEqual([])
    expect(server.items.layout?.value).toEqual(mine)
    expect(server.items.onboarding?.value).toEqual(ends.onboarding)
  })

  it('sends the page again to an account that was made again', async () => {
    const { comeBack } = await syncedTab()
    server = fakeAccountServer()
    await comeBack()
    expect(server.items.layout?.value).toEqual(SYNC_LAYOUT)
  })
})

describe('edits and arrivals', () => {
  /** The latest body sent for an item, with what it says of the value. */
  const lastPut = (name = 'settings') => puts(name).at(-1)?.body as Record<string, unknown>
  const edits = async (name = 'settings') =>
    (await fakeBrowser.storage.local.get(`sync-edit:${name}`))[`sync-edit:${name}`] as
      Edit | undefined
  const font = (name: string) => ({ ...DEFAULT_SETTINGS, font: name }) as typeof DEFAULT_SETTINGS
  /** What a person does on the page. */
  const edit = (name: string) => settingsItem.setValue(font(name))
  /** What browser sync brings. */
  const arrive = (name: string) => save({ settings: font(name) })
  const stored = async () => ((await synced()).settings as { font: string }).font
  const held = () => (server.items.settings?.value as { font: string }).font
  const settled = (name = 'first') => syncedTab({ settings: font(name) })
  const elsewhere = (name: string) => server.put('settings', font(name))

  it('sends a save of the page as an edit, with an id that goes once it is taken', async () => {
    await settled()
    await edit('mine')
    const { base, content: said, id } = (await edits())!
    expect(said).toBe(content(font('mine')))
    await settle()
    expect(lastPut()).toEqual({ edit: { base, id, replaced: [] }, value: font('mine') })
    expect(base).toBe(1)
    expect(await edits()).toBeUndefined()
  })

  it('sends what came by browser sync as an arrival, and records nothing of a pull', async () => {
    const { comeBack } = await settled()
    await arrive('sibling')
    await settle()
    expect(lastPut()).not.toHaveProperty('edit')
    expect(held()).toBe('sibling')

    elsewhere('apart')
    await vi.advanceTimersByTimeAsync(MINUTE)
    await comeBack()
    expect(await stored()).toBe('apart')
    expect(await edits()).toBeUndefined()
  })

  it('keeps one id through a failure, a retry, a closed tab and another tab', async () => {
    const { stop } = await settled()
    server.answer = ({ method }) =>
      method === 'PUT' ? new Response(null, { status: 503 }) : undefined
    await edit('mine')
    await settle()
    await vi.advanceTimersByTimeAsync(MINUTE)
    stop()
    await openTab()
    const ids = puts('settings').map(({ body }) => (body as { edit: Edit }).edit.id)
    expect(ids.length).toBeGreaterThanOrEqual(3)
    expect(new Set(ids)).toEqual(new Set([(await edits())!.id]))
  })

  it('takes the account’s when an edit it already sent was taken and gone past', async () => {
    const { stop } = await settled()
    server.answer = (request) => {
      if (request.method !== 'PUT') return undefined
      // Taken, but the answer is lost.
      up()
      return server
        .fetch('https://server.test/v1/sync/settings', {
          body: JSON.stringify(request.body),
          method: 'PUT',
        })
        .then(() => Promise.reject(new TypeError('Failed to fetch')))
    }
    await edit('mine')
    await settle()
    expect(held()).toBe('mine')
    stop()
    elsewhere('later')

    await openTab()
    expect(held()).toBe('later')
    expect(await stored()).toBe('later')
    expect(await edits()).toBeUndefined()
  })

  it('takes the account’s in place of an arrival the account has held before', async () => {
    const { stop } = await settled()
    stop()
    elsewhere('second')
    elsewhere('third')
    await arrive('second')
    await openTab()
    expect(held()).toBe('third')
    expect(await stored()).toBe('third')
  })

  it('sends an edit back to a page the account has held before', async () => {
    await settled()
    await edit('second')
    await settle()
    await edit('first')
    await settle()
    expect(held()).toBe('first')
  })

  it('names what an edit replaced before it was sent, going back to the start included', async () => {
    await settled()
    await edit('m')
    await edit('mi')
    await edit('first')
    await settle()
    const hashes = await Promise.all(['m', 'mi'].map((name) => contentHash(content(font(name)))))
    expect(puts('settings')).toHaveLength(1)
    expect((lastPut().edit as Edit).replaced).toEqual(hashes)

    // As another browser would send it, had browser sync taken it there.
    await arrive('mi')
    await settle()
    expect(held()).toBe('first')
    expect(await stored()).toBe('first')
  })

  it('refuses what comes over a value just pulled, as browser sync may not have that yet', async () => {
    const { comeBack } = await settled()
    elsewhere('second')
    await comeBack()
    expect(await stored()).toBe('second')
    await arrive('first')
    await settle()
    expect(held()).toBe('second')
    expect(await stored()).toBe('second')
  })

  it('takes a sibling’s return to an old page, once the last one has long been in place', async () => {
    const { comeBack } = await settled()
    await edit('second')
    await settle()
    await vi.advanceTimersByTimeAsync(11 * MINUTE)
    await comeBack()
    await arrive('first')
    await settle()
    expect(held()).toBe('first')
    expect(await stored()).toBe('first')
  })

  it('takes a sibling’s quick there and back, which both came by browser sync', async () => {
    await settled()
    await arrive('second')
    await settle()
    await arrive('first')
    await settle()
    expect(held()).toBe('first')
  })

  it('does not take a return to an old page over a change made apart', async () => {
    const { comeBack } = await settled()
    await edit('second')
    await settle()
    await vi.advanceTimersByTimeAsync(11 * MINUTE)
    await comeBack()
    elsewhere('apart')
    await arrive('first')
    await settle()
    expect(held()).toBe('apart')
    expect(await stored()).toBe('apart')
  })

  describe('found the next day, with no tab open in between', () => {
    /** This browser turns a page on, and its tab closes. */
    const turnOn = async () => {
      const tab = await settled('off')
      await edit('on')
      await settle()
      expect(held()).toBe('on')
      tab.stop()
      server.requests.length = 0
    }

    it('takes a sibling’s return to a page that was here before', async () => {
      await turnOn()
      await vi.advanceTimersByTimeAsync(24 * 60 * MINUTE)
      await arrive('off')
      await openTab()
      expect(held()).toBe('off')
      expect(await stored()).toBe('off')
    })

    it('refuses it within ten minutes, as Chrome may have put the old page back itself', async () => {
      await turnOn()
      await arrive('off')
      await vi.advanceTimersByTimeAsync(9 * MINUTE)
      await openTab()
      expect(held()).toBe('on')
      expect(await stored()).toBe('on')
    })

    it.each([
      ['on', 24 * 60 * MINUTE],
      ['back', -24 * 60 * MINUTE],
    ])('goes by the server’s time when this browser’s clock was moved %s', async (_name, moved) => {
      await turnOn()
      const { now } = server
      server.now = () => now() - moved
      vi.setSystemTime(Date.now() + moved)
      await arrive('off')
      await openTab()
      expect(held()).toBe('on')
      expect(await stored()).toBe('on')
    })

    it('refuses it when the server does not say what time it is', async () => {
      await turnOn()
      await vi.advanceTimersByTimeAsync(24 * 60 * MINUTE)
      server.now = () => Number.NaN
      await arrive('off')
      await openTab()
      expect(held()).toBe('on')
    })

    it.each([
      ['never here', false],
      ['here only as it was refused', true],
    ])('refuses a page that was %s, which may have been on its way before', async (_name, once) => {
      const { comeBack, stop } = await settled('zero')
      elsewhere('one')
      elsewhere('two')
      if (once) await arrive('one')
      if (once) await settle()
      else await comeBack()
      expect(await stored()).toBe('two')
      stop()
      await arrive('one')
      await vi.advanceTimersByTimeAsync(24 * 60 * MINUTE)
      await openTab()
      expect(held()).toBe('two')
      expect(await stored()).toBe('two')
    })
  })

  it('does not send stored settings as they come over the first the account gets', async () => {
    const { comeBack } = await syncedTab({ layout: SYNC_LAYOUT })
    await save({ settings: DEFAULT_SETTINGS })
    await settle()
    expect(puts()).toEqual([])
    elsewhere('theirs')
    await vi.advanceTimersByTimeAsync(MINUTE)
    await comeBack()
    expect(await stored()).toBe('theirs')
    expect(held()).toBe('theirs')
  })

  it('waits for a save to be recorded before it looks at the item', async () => {
    const { comeBack } = await settled()
    elsewhere('second')
    await comeBack()
    await vi.advanceTimersByTimeAsync(MINUTE)
    let record = () => {}
    vi.mocked(crypto.subtle.digest).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          record = () => resolve(new ArrayBuffer(32))
        }),
    )
    const saved = edit('first')
    await flush()
    await comeBack()
    record()
    await saved
    await settle()
    expect(held()).toBe('first')
    expect(await stored()).toBe('first')
  })

  it('keeps this browser’s page by choice even if the account has held it before', async () => {
    elsewhere('mine')
    elsewhere('theirs')
    await arrive('mine')
    await signIn()
    const { sync } = await openTab()
    await sync.choose('browser')
    await flush()
    expect(held()).toBe('mine')
  })

  it('gives up its edits when the account’s page is chosen', async () => {
    elsewhere('theirs')
    await arrive('mine')
    await signIn()
    const { sync } = await openTab()
    await edit('m')
    await edit('my')
    await sync.choose('account')
    await flush()
    expect(await stored()).toBe('theirs')
    expect(held()).toBe('theirs')
    expect(await edits()).toBeUndefined()
  })

  it('does not bring back at a first sign-in what the account was changed from', async () => {
    server.put('settings', DIM_OFF)
    server.put('settings', DEFAULT_SETTINGS)
    await save({ settings: DIM_OFF })
    await signIn()
    await openTab()
    expect(server.items.settings?.value).toEqual(DEFAULT_SETTINGS)
    expect((await synced()).settings).toEqual(DEFAULT_SETTINGS)
  })

  it('forgets an edit that browser sync has replaced, once both sides agree', async () => {
    await settled()
    down()
    await edit('mine')
    await arrive('sibling')
    up()
    await settle()
    await settle()
    await save({ layout: SYNC_LAYOUT })
    await settle()
    expect(held()).toBe('sibling')
    expect(await edits()).toBeUndefined()
  })

  describe('in the hour after a first sign-in that took the account’s page', () => {
    const takeAccounts = async () => {
      server.put('settings', font('old'))
      server.put('settings', font('account'))
      await signIn()
      const tab = await openTab()
      expect(await stored()).toBe('account')
      return tab
    }

    it('asks when this browser’s own page arrives after all, and sends nothing', async () => {
      const { sync } = await takeAccounts()
      await arrive('late')
      await settle()
      expect(sync.status.needsChoice).toBe(true)
      expect(held()).toBe('account')
      expect(await stored()).toBe('late')

      await sync.choose('browser')
      expect(held()).toBe('late')
      expect(sync.status.needsChoice).toBe(false)
      // The page is theirs now, and what comes after is a change like any other.
      await arrive('later')
      await settle()
      expect(held()).toBe('later')
    })

    it('goes back to the account’s when that is chosen, and may ask again', async () => {
      const { sync } = await takeAccounts()
      await arrive('late')
      await settle()
      await sync.choose('account')
      await flush()
      expect(await stored()).toBe('account')
      await save({ layout: SYNC_LAYOUT })
      await settle()
      expect(sync.status.needsChoice).toBe(true)
    })

    it('takes the account’s without a question over settings as they come, or an old page', async () => {
      const { sync } = await takeAccounts()
      for (const late of [DEFAULT_SETTINGS, font('old')]) {
        await save({ settings: late })
        await settle()
        expect(await stored()).toBe('account')
      }
      expect(sync.status.needsChoice).toBe(false)
      expect(held()).toBe('account')
    })

    it('asks nothing when what arrives is what the account has by now', async () => {
      const { sync } = await takeAccounts()
      elsewhere('late')
      await arrive('late')
      await settle()
      expect(sync.status.needsChoice).toBe(false)
      expect(held()).toBe('late')
      server.requests.length = 0
      await save({ onboarding: { dismissed: [], welcomed: true } })
      await settle()
      expect(puts('settings')).toEqual([])
    })

    it('sends an edit, and an arrival once the hour is over', async () => {
      const { sync } = await takeAccounts()
      await edit('mine')
      await settle()
      expect(held()).toBe('mine')
      await vi.advanceTimersByTimeAsync(60 * MINUTE)
      await arrive('late')
      await settle()
      expect(sync.status.needsChoice).toBe(false)
      expect(held()).toBe('late')
    })
  })
})

describe('the background and the favourites', () => {
  const COLOUR = { colour: '#1d3557', favouritesOnly: false, kind: 'colour', v: 1 } as const
  const hearts = (...ids: string[]) => ({ ids, v: 1 as const })

  it('go to the account as edits, and come from it without being sent back', async () => {
    const { comeBack } = await syncedTab()
    await backgroundItem.setValue(COLOUR)
    await favouritesItem.setValue(hearts('a'))
    await settle()
    expect(server.items.background?.value).toEqual(COLOUR)
    expect(server.items.favourites?.value).toEqual(hearts('a'))
    for (const { body } of puts()) expect(body).toHaveProperty('edit.id')

    server.requests.length = 0
    const theirs = { ...COLOUR, colour: '#e63946', future: { kept: true } }
    server.put('background', theirs)
    server.put('favourites', hearts('b', 'c'))
    await vi.advanceTimersByTimeAsync(MINUTE)
    await comeBack()
    expect(await synced()).toMatchObject({ background: theirs, favourites: hearts('b', 'c') })
    expect(puts()).toEqual([])
  })

  it('follow the later save, so a favourite removed elsewhere stays removed', async () => {
    const { comeBack } = await syncedTab({ favourites: hearts('a', 'b') })
    server.put('favourites', hearts('b'))
    await comeBack()
    await favouritesItem.setValue(hearts('c', 'b'))
    await settle()
    expect(server.items.favourites?.value).toEqual(hearts('c', 'b'))
  })

  it.each([
    ['background', DEFAULT_BACKGROUND, COLOUR],
    ['favourites', hearts(), hearts('a')],
  ])('raise no question with a %s as it comes, and one when both differ', async (...row) => {
    const [name, plain, arranged] = row
    await save({ [name]: plain })
    server.put(name, arranged)
    await signIn()
    const { stop, sync } = await openTab()
    expect(sync.status.needsChoice).toBe(false)
    expect((await synced())[name]).toEqual(arranged)

    stop()
    await fakeBrowser.storage.local.clear()
    await save({ [name]: name === 'background' ? { ...COLOUR, colour: '#e63946' } : hearts('z') })
    await signIn()
    expect((await openTab()).sync.status.needsChoice).toBe(true)
  })

  it('go with the page that gives way at a first sign-in, though the other has none', async () => {
    await save({ background: COLOUR, favourites: hearts('a') })
    server.put('layout', SYNC_LAYOUT)
    await signIn()
    const { sync } = await openTab()
    await sync.choose('account')
    await settle()
    expect(await synced()).toEqual({ layout: SYNC_LAYOUT })
    expect(puts()).toEqual([])
    expect(await backgroundItem.getValue()).toEqual(DEFAULT_BACKGROUND)

    await fakeBrowser.storage.local.clear()
    server.put('background', COLOUR)
    server.put('favourites', hearts('a'))
    await save({ layout: OTHER_LAYOUT })
    await signIn()
    const second = await openTab()
    await second.sync.choose('browser')
    await settle()
    expect(server.items.background?.value).toEqual(DEFAULT_BACKGROUND)
    expect(server.items.favourites?.value).toEqual(hearts())
  })

  it('leave the page and the last sync alone when the account has no room for the favourites', async () => {
    const { comeBack, sync } = await syncedTab({ favourites: hearts('a') })
    const { lastSyncedAt } = sync.status
    // The page's browser would refuse these too, at the same size; the test's does not.
    const many = hearts(...Array.from({ length: 303 }, (_, at) => String(at).padStart(24, '0')))
    await favouritesItem.setValue(many)
    await settle()
    for (let turn = 0; turn < 3; turn += 1) {
      await vi.advanceTimersByTimeAsync(MINUTE)
      await comeBack()
    }
    expect((await synced()).favourites).toEqual(many)
    expect(server.items.favourites?.value).toEqual(hearts('a'))
    expect(puts('favourites')).toHaveLength(1)
    expect(sync.status.lastSyncedAt).toBe(lastSyncedAt)

    await favouritesItem.setValue({ ...many, ids: many.ids.slice(1) })
    await settle()
    expect((server.items.favourites?.value as typeof many).ids).toHaveLength(302)
    expect(sync.status.lastSyncedAt).toBeGreaterThan(lastSyncedAt!)
  })
})

describe('icons', () => {
  const icon = (base64 = 'YQ==') => ({ data: `data:image/webp;base64,${base64}`, v: 1 })
  /** A Layout of Quick dials with these icons. */
  const dials = (...ids: string[]) => ({
    v: 2,
    widgets: ids.map((id) => ({ id: `dial-${id}`, options: { icon: id }, type: 'quick-dial' })),
  })
  const [ONE, TWO, THREE] = ['one00000', 'two00000', 'three000'] as const
  const here = async () =>
    Object.keys(await synced())
      .filter((key) => key.startsWith('icon:'))
      .sort()
  const there = () => Object.keys(server.icons).sort()
  const names = (...ids: string[]) => ids.map((id) => `icon:${id}`).sort()
  const paths = () => puts().map(({ path }) => path.replace('/v1/sync/', ''))
  const record = async () => (await fakeBrowser.storage.local.get('sync')).sync as SyncRecord
  /** A browser and an account that agree on a page of Quick dials. */
  const dialsTab = async (...ids: string[]) => {
    for (const id of ids) {
      await save({ [`icon:${id}`]: icon() })
      server.putIcon(`icon:${id}`, icon())
    }
    return syncedTab({ layout: dials(...ids) })
  }

  it('are sent before the Layout that names them, once, and no others', async () => {
    const { comeBack, sync } = await dialsTab()
    await save({ [`icon:${THREE}`]: icon() })
    const id = await saveIcon(icon('Yg==').data)
    await save({ layout: dials(id) })
    await settle()
    expect(paths()).toEqual([`icon:${id}`, 'layout'])
    expect(puts()[0]?.body).toEqual({ value: icon('Yg==') })
    expect(sync.status.lastSyncedAt).toBe(Date.now() - 1)

    await vi.advanceTimersByTimeAsync(MINUTE)
    await comeBack()
    expect(paths()).toHaveLength(2)
    expect(there()).toEqual(names(id))
  })

  it('are stored before the Layout that names them, and no others', async () => {
    const { comeBack } = await dialsTab()
    server.putIcon(`icon:${ONE}`, icon())
    server.putIcon(`icon:${TWO}`, icon('Yg=='))
    server.putIcon(`icon:${THREE}`, icon())
    server.put('layout', dials(ONE, TWO))
    const set = vi.spyOn(fakeBrowser.storage.sync, 'set')
    await comeBack()
    expect(set.mock.calls.flatMap(([items]) => Object.keys(items))).toEqual([
      `icon:${ONE}`,
      `icon:${TWO}`,
      'layout',
    ])
    expect((await synced())[`icon:${TWO}`]).toEqual(icon('Yg=='))
    expect(server.of('GET', '/v1/sync/icon:')).toHaveLength(2)
    expect(puts()).toEqual([])
  })

  it.each([
    ['the server fails to give', () => new Response(null, { status: 503 })],
    ['a request does not get through for', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('hold no Layout up that %s one, and are asked for again', async (_name, fail) => {
    const { comeBack, sync } = await dialsTab()
    const { lastSyncedAt } = sync.status
    for (const id of [ONE, TWO]) server.putIcon(`icon:${id}`, icon())
    server.put('layout', dials(ONE, TWO))
    server.answer = ({ path }) => (path.startsWith('/v1/sync/icon:') ? fail() : undefined)
    await comeBack()
    expect((await synced()).layout).toEqual(dials(ONE, TWO))
    expect(await here()).toEqual([])
    // The second would only fail as well.
    expect(server.of('GET', '/v1/sync/icon:')).toHaveLength(1)
    expect(sync.status.lastSyncedAt).toBe(lastSyncedAt)

    up()
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(await here()).toEqual(names(ONE, TWO))
    expect(sync.status.lastSyncedAt).toBeGreaterThan(lastSyncedAt!)
    expect(puts()).toEqual([])
  })

  it('that the browser has no room for hold no Layout up, nor the ones it has room for', async () => {
    const { comeBack, sync } = await dialsTab()
    const { lastSyncedAt } = sync.status
    for (const id of [ONE, TWO]) server.putIcon(`icon:${id}`, icon())
    server.put('layout', dials(ONE, TWO))
    const area = fakeBrowser.storage.sync
    const set = area.set.bind(area) as (items: object) => Promise<void>
    const full = vi.spyOn(area, 'set').mockImplementation(async (items) => {
      if (`icon:${ONE}` in items) throw new Error('QUOTA_BYTES')
      return set(items)
    })
    await comeBack()
    expect((await synced()).layout).toEqual(dials(ONE, TWO))
    expect(await here()).toEqual(names(TWO))
    expect(sync.status.lastSyncedAt).toBe(lastSyncedAt)

    full.mockRestore()
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(await here()).toEqual(names(ONE, TWO))
  })

  it('that reach the account after their Layout are taken by a later pass', async () => {
    const { comeBack } = await dialsTab()
    server.put('layout', dials(ONE))
    await comeBack()
    expect((await synced()).layout).toEqual(dials(ONE))
    expect(await here()).toEqual([])

    server.putIcon(`icon:${ONE}`, icon())
    await vi.advanceTimersByTimeAsync(MINUTE)
    await comeBack()
    expect(await here()).toEqual(names(ONE))
  })

  it('that browser sync brings after their Layout are sent by a later pass', async () => {
    const { comeBack } = await dialsTab()
    await save({ layout: dials(ONE) })
    await settle()
    expect(paths()).toEqual(['layout'])
    await save({ [`icon:${ONE}`]: icon() })
    await vi.advanceTimersByTimeAsync(MINUTE)
    await comeBack()
    expect(there()).toEqual(names(ONE))
    expect(paths()).toEqual(['layout', `icon:${ONE}`])
  })

  it('hold the Layout back while they cannot be sent for now', async () => {
    await dialsTab()
    server.answer = ({ path }) =>
      path === `/v1/sync/icon:${ONE}` ? new Response(null, { status: 503 }) : undefined
    await save({ [`icon:${ONE}`]: icon(), layout: dials(ONE) })
    await settle()
    expect(paths()).toEqual([`icon:${ONE}`])
    up()
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(paths()).toEqual([`icon:${ONE}`, `icon:${ONE}`, 'layout'])
  })

  it.each([
    [409, 'too_many_icons'],
    [413, 'too_large'],
    [422, 'invalid'],
  ])('refused with a %i let the Layout go, and wait for a change', async (status, error) => {
    const { comeBack, sync } = await dialsTab()
    const { lastSyncedAt } = sync.status
    server.answer = ({ method, path }) =>
      method === 'PUT' && path.startsWith('/v1/sync/icon:')
        ? new Response(JSON.stringify({ error }), { status })
        : undefined
    await save({ [`icon:${ONE}`]: icon(), layout: dials(ONE) })
    await settle()
    expect(server.items.layout?.value).toEqual(dials(ONE))
    // Once more, as the account's Layout is another now, and may name less.
    for (let turn = 0; turn < 4; turn += 1) {
      await vi.advanceTimersByTimeAsync(20 * MINUTE)
      await comeBack()
    }
    await openTab()
    expect(puts(`icon:${ONE}`)).toHaveLength(2)
    expect(sync.status.lastSyncedAt).toBe(lastSyncedAt)

    up()
    server.putIcon(`icon:${THREE}`, icon())
    await vi.advanceTimersByTimeAsync(MINUTE)
    await comeBack()
    expect(there()).toEqual(names(ONE, THREE))
    expect(sync.status.lastSyncedAt).toBeGreaterThan(lastSyncedAt!)
    expect((await record()).refusedIcons).toEqual({})
  })

  it('are sent again when the account has let them go and the Layout names them after all', async () => {
    const { comeBack } = await dialsTab(ONE)
    server.put('layout', dials())
    await comeBack()
    delete server.icons[`icon:${ONE}`]
    server.rev += 1
    await save({ layout: { ...dials(ONE), edited: true } })
    await vi.advanceTimersByTimeAsync(MINUTE)
    await comeBack()
    expect(there()).toEqual(names(ONE))
    expect(server.items.layout?.value).toEqual({ ...dials(ONE), edited: true })
  })

  it('stay when they are let go of while a Layout that names them is on its way', async () => {
    const { comeBack } = await dialsTab(TWO)
    await save({ [`icon:${ONE}`]: icon() })
    server.putIcon(`icon:${ONE}`, icon())
    server.putIcon(`icon:${THREE}`, icon())
    server.put('layout', dials(ONE, THREE))
    server.answer = async ({ path }) => {
      if (path !== `/v1/sync/icon:${THREE}`) return undefined
      // The Layout that names it is not stored yet.
      expect((await synced()).layout).toEqual(dials(TWO))
      await releaseIcon(ONE)
      return undefined
    }
    await comeBack()
    expect(await here()).toEqual(names(ONE, THREE, TWO))
    expect((await record()).arriving).toBeUndefined()
  })

  it('wait for a clean-up that has begun before their Layout is said to be on its way', async () => {
    const { comeBack } = await dialsTab(TWO)
    await save({ [`icon:${ONE}`]: icon() })
    server.putIcon(`icon:${ONE}`, icon())
    server.put('layout', dials(ONE))
    let finish = () => {}
    const cleaning = syncedItems.icons.exclusively(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    await comeBack()
    expect((await record()).arriving).toBeUndefined()
    expect((await synced()).layout).toEqual(dials(TWO))

    // It had found that no Layout names this one.
    await fakeBrowser.storage.sync.remove(`icon:${ONE}`)
    finish()
    await cleaning
    await flush()
    expect((await synced()).layout).toEqual(dials(ONE))
    expect(await here()).toEqual(names(ONE, TWO))
  })

  it('are not stored when someone signed out in another tab while one was on its way', async () => {
    const { comeBack } = await syncedTab({ layout: dials(ONE) })
    server.putIcon(`icon:${ONE}`, icon())
    const { fetch } = server
    server.fetch = async (input, init) => {
      const response = await fetch(input, { ...init, signal: undefined })
      if (!String(input).includes('/icon:')) return response
      // Only what is stored tells: this tab has not heard of it yet.
      const { json } = response
      response.json = async () => {
        vi.spyOn(AbortController.prototype, 'abort').mockImplementation(() => {})
        await signOut()
        return json.call(response)
      }
      return response
    }
    await comeBack()
    expect(server.of('GET', '/v1/sync/icon:')).toHaveLength(1)
    expect(await synced()).toEqual({ layout: dials(ONE) })
  })

  describe('when browser sync has no room for two pages of them', () => {
    const big = (id: string) => icon(Buffer.from(id.padEnd(4482)).toString('base64'))
    const eight = (name: string) => Array.from({ length: 8 }, (_, at) => `${name}${at}000`)
    const [MINE, THEIRS] = [eight('mine'), eight('acct')]
    /** With the addresses that take the account's Layout to several KB. */
    const long = (...ids: string[]) => {
      const { v, widgets } = dials(...ids)
      const url = `https://example.com/${'x'.repeat(700)}`
      return {
        v,
        widgets: widgets.map((one) => ({ ...one, options: { ...one.options, url } })),
      }
    }
    /** The browser's limit on all that it syncs, with something that happens before each write. */
    const limit = (before: (items: object) => void) => {
      const area = fakeBrowser.storage.sync
      const set = area.set.bind(area) as (items: object) => Promise<void>
      vi.spyOn(area, 'set').mockImplementation(async (items) => {
        before(items)
        const all = Object.entries({ ...(await synced()), ...items })
        const bytes = all.reduce((sum, [key, value]) => sum + key.length + content(value).length, 0)
        if (bytes > 102_400) throw new Error('QUOTA_BYTES quota exceeded')
        return set(items)
      })
    }
    const question = async (before: (items: object) => void = () => {}) => {
      for (const id of MINE) await save({ [`icon:${id}`]: big(id) })
      // Of a Widget taken off the page just now, whose Undo is still up.
      await save({ [`icon:${ONE}`]: icon(), layout: dials(...MINE) })
      // With this there is no room for all 16 pictures, whatever the Layout.
      const favourites = { ids: MINE.map((id) => id.repeat(90)), v: 1 }
      await save({ favourites })
      server.put('favourites', favourites)
      for (const id of THEIRS) server.putIcon(`icon:${id}`, big(id))
      server.put('layout', long(...THEIRS))
      limit(before)
      await signIn()
      const tab = await openTab()
      expect(tab.sync.status.needsChoice).toBe(true)
      return tab
    }

    /** What the usual clean-up does once the icons of the page before have been unused for a day. */
    const cleanUp = () => fakeBrowser.storage.sync.remove(MINE.map((id) => `icon:${id}`))

    it('the account’s page is taken, and what does not fit comes after the clean-up', async () => {
      const { sync } = await question()
      await sync.choose('account')
      await settle()
      expect((await synced()).layout).toEqual(long(...THEIRS))
      const stored = await here()
      expect(stored).toEqual(expect.arrayContaining(names(ONE, ...MINE)))
      expect(stored).not.toEqual(expect.arrayContaining(names(...THEIRS)))
      expect(sync.status.lastSyncedAt).toBeNull()

      await cleanUp()
      await vi.advanceTimersByTimeAsync(10 * MINUTE)
      expect(await here()).toEqual(names(...THEIRS, ONE))
      expect(sync.status.lastSyncedAt).not.toBeNull()
      expect((await record()).arriving).toBeUndefined()
    })

    it('it is taken though a tab closed once the icons had come, and before the Layout', async () => {
      let close = () => {}
      const { stop, sync } = await question((items) => {
        if ('layout' in items) close()
      })
      close = stop
      await sync.choose('account')
      expect((await synced()).layout).toEqual(dials(...MINE))
      expect((await here()).length).toBeGreaterThan(14)
      close = () => {}

      await vi.advanceTimersByTimeAsync(MINUTE)
      await openTab()
      await flush()
      expect((await synced()).layout).toEqual(long(...THEIRS))
      expect(await here()).toEqual(expect.arrayContaining(names(ONE, ...MINE)))
    })

    it('nothing more is deleted once someone has signed out', async () => {
      const { sync } = await question()
      const remove = fakeBrowser.storage.sync.remove.bind(fakeBrowser.storage.sync)
      let deleted = 0
      vi.spyOn(fakeBrowser.storage.sync, 'remove').mockImplementation(async (keys) => {
        deleted += 1
        await remove(keys)
        await signOut()
      })
      await sync.choose('account')
      await settle()
      expect(deleted).toBe(1)
      expect((await synced()).layout).toEqual(dials(...MINE))
    })
  })

  it('of a newer version are stored as they are, and never sent', async () => {
    const { comeBack } = await dialsTab()
    const newer = { ...icon(), v: 2 }
    server.putIcon(`icon:${ONE}`, newer)
    server.put('layout', dials(ONE, TWO))
    await save({ [`icon:${TWO}`]: newer })
    await comeBack()
    expect((await synced())[`icon:${ONE}`]).toEqual(newer)
    expect((await iconItem(ONE).read()).newer).toBe(true)
    expect(puts()).toEqual([])
  })

  it('are left out with a server that keeps none', async () => {
    const { comeBack, sync } = await dialsTab()
    server.answer = async (request) => {
      if (request.method !== 'GET') return undefined
      return new Response(JSON.stringify({ items: server.items, rev: server.rev, tag: 'old' }))
    }
    await vi.advanceTimersByTimeAsync(MINUTE)
    await comeBack()
    await save({ [`icon:${ONE}`]: icon(), layout: dials(ONE) })
    await settle()
    expect(paths()).toEqual(['layout'])
    expect(sync.status.lastSyncedAt).toBe(Date.now() - 1)
  })

  it('are neither sent nor asked for by a browser where nobody is signed in', async () => {
    await save({ [`icon:${ONE}`]: icon(), layout: dials(ONE) })
    server.putIcon(`icon:${TWO}`, icon())
    const { comeBack } = await openTab()
    await comeBack()
    await vi.advanceTimersByTimeAsync(60 * MINUTE)
    expect(server.requests).toEqual([])
  })

  describe('at a first sign-in', () => {
    const both = async () => {
      await save({ [`icon:${ONE}`]: icon(), layout: dials(ONE) })
      server.putIcon(`icon:${TWO}`, icon())
      server.put('layout', dials(TWO))
      await signIn()
      return openTab()
    }

    it('go nowhere while the question is open', async () => {
      const { sync } = await both()
      expect(sync.status.needsChoice).toBe(true)
      expect(await here()).toEqual(names(ONE))
      expect(there()).toEqual(names(TWO))
      expect(server.of('GET', '/v1/sync/icon:')).toEqual([])
    })

    it.each([
      ['account', [ONE, TWO], [TWO]],
      ['browser', [ONE], [ONE, TWO]],
    ] as const)('come with the page of the %s', async (choice, onBrowser, onAccount) => {
      const { sync } = await both()
      await sync.choose(choice)
      await settle()
      expect(await here()).toEqual(names(...onBrowser))
      expect(there()).toEqual(names(...onAccount))
      expect(sync.status.lastSyncedAt).not.toBeNull()
    })

    it('go nowhere with this browser’s own page when it arrives within the hour', async () => {
      server.put('layout', dials())
      await signIn()
      const { sync } = await openTab()
      await save({ [`icon:${ONE}`]: icon(), layout: dials(ONE) })
      await settle()
      expect(sync.status.needsChoice).toBe(true)
      expect(there()).toEqual([])
    })
  })

  it('stay with the page at a sign-out', async () => {
    const { stop } = await dialsTab(ONE)
    await signOut()
    await settle()
    stop()
    expect(await synced()).toEqual({ [`icon:${ONE}`]: icon(), layout: dials(ONE) })
  })
})

describe('a sign-in to the same account again', () => {
  const font = (name: string) => ({ ...DEFAULT_SETTINGS, font: name }) as typeof DEFAULT_SETTINGS
  const stored = async () => ((await synced()).settings as { font: string }).font
  const held = () => (server.items.settings?.value as { font: string }).font
  /** Signed out through the client, and in again, with something done in between. */
  const away = async (happens: () => Promise<unknown>) => {
    const tab = await syncedTab({ settings: DEFAULT_SETTINGS })
    await settingsItem.setValue(font('second'))
    await settle()
    await tab.account.signOut()
    await flush()
    const local = await fakeBrowser.storage.local.get(null)
    await happens()
    await vi.advanceTimersByTimeAsync(24 * 60 * MINUTE)
    expect(await fakeBrowser.storage.local.get(null)).toEqual(local)
    await tab.account.verify(EMAIL, '123456')
    await flush()
    return tab
  }

  it('asks about a page that was changed meanwhile, back to an earlier one or the first', async () => {
    const { account, sync } = await away(() => settingsItem.setValue(DEFAULT_SETTINGS))
    expect(sync.status.needsChoice).toBe(true)
    // Still open after another sign-out, though settings as they come are no page of their own.
    await account.signOut()
    await account.verify(EMAIL, '123456')
    await flush()
    expect(sync.status.needsChoice).toBe(true)
    expect((await synced()).settings).toEqual(DEFAULT_SETTINGS)
    expect(held()).toBe('second')

    await sync.choose('browser')
    await flush()
    expect(server.items.settings?.value).toEqual(DEFAULT_SETTINGS)
    expect(sync.status.needsChoice).toBe(false)
  })

  it('takes the account’s page back when that is chosen, and asks no more', async () => {
    const { comeBack, sync } = await away(() => settingsItem.setValue(font('mine')))
    await sync.choose('account')
    await flush()
    expect(await stored()).toBe('second')
    await vi.advanceTimersByTimeAsync(MINUTE)
    await comeBack()
    expect(sync.status.needsChoice).toBe(false)
    expect(held()).toBe('second')
  })

  it('keeps the question through an edit, a new tab and another sign-out', async () => {
    const tab = await away(() => settingsItem.setValue(font('mine')))
    await settingsItem.setValue(font('mine too'))
    await vi.advanceTimersByTimeAsync(MINUTE)
    await tab.comeBack()
    expect((await openTab()).sync.status.needsChoice).toBe(true)
    await tab.account.signOut()
    await tab.account.verify(EMAIL, '123456')
    await flush()
    expect(tab.sync.status.needsChoice).toBe(true)
    expect(held()).toBe('second')
  })

  it.each([
    ['nothing was changed', async () => {}],
    ['only the account was', async () => server.put('settings', font('theirs'))],
    [
      'both were, to the same',
      async () => {
        server.put('settings', font('same'))
        await settingsItem.setValue(font('same'))
      },
    ],
  ])('asks nothing when %s', async (_name, happens) => {
    const { sync } = await away(happens)
    expect(sync.status.needsChoice).toBe(false)
    expect(await stored()).toBe(held())
    expect(puts('settings')).toHaveLength(1)
  })

  it('sends an edit made before the sign-out, which is known to be one', async () => {
    const tab = await syncedTab({ settings: DEFAULT_SETTINGS })
    down()
    await settingsItem.setValue(font('offline'))
    await tab.account.signOut()
    up()
    await tab.account.verify(EMAIL, '123456')
    await flush()
    expect(tab.sync.status.needsChoice).toBe(false)
    expect(held()).toBe('offline')
  })
})

describe('a server whose database was restored', () => {
  it('is read in full, though its revision is one this browser has seen', async () => {
    const { comeBack } = await syncedTab()
    server.items.layout = { v: 2, value: OTHER_LAYOUT }
    server.history = 'two'
    await comeBack()
    expect((await synced()).layout).toEqual(OTHER_LAYOUT)
  })
})

describe('writing what was pulled', () => {
  /** The items, with something that happens just before the first write of a pull. */
  const before = (happens: () => Promise<unknown>) => {
    let isDone = false
    return {
      ...syncedItems,
      item: (name: string) => {
        const item = syncedItems.item(name)
        return (
          item && {
            ...item,
            write: async (value: unknown, from: unknown) => {
              if (!isDone) {
                isDone = true
                await happens()
              }
              return item.write(value, from)
            },
          }
        )
      },
    }
  }

  it('leaves an edit made between the plan and the write, and sends it', async () => {
    const { stop } = await syncedTab({ settings: DEFAULT_SETTINGS })
    stop()
    server.put('settings', DIM_OFF)
    const mine = { ...DEFAULT_SETTINGS, font: 'geist' } as const
    await openTab({ items: before(() => settingsItem.setValue(mine)) })
    expect((await synced()).settings).toEqual(mine)
    await settle()
    expect(server.items.settings?.value).toEqual(mine)
  })

  it('merges onboarding again when an id was added between the plan and the write', async () => {
    const seen = (...dismissed: string[]) => ({ dismissed, welcomed: true })
    const { stop } = await syncedTab({ onboarding: seen('a') })
    stop()
    server.put('onboarding', seen('a', 'there'))
    await openTab({ items: before(() => save({ onboarding: seen('a', 'here') })) })
    await settle()
    const { onboarding } = (await synced()) as { onboarding: ReturnType<typeof seen> }
    expect([...onboarding.dismissed].sort()).toEqual(['a', 'here', 'there'])
    expect(server.items.onboarding?.value).toEqual(onboarding)
  })

  it('holds onboarding back while the browser will not store what was merged', async () => {
    const seen = (...dismissed: string[]) => ({ dismissed, welcomed: true })
    const { comeBack } = await syncedTab({ onboarding: seen() })
    await save({ onboarding: seen('here') })
    server.put('onboarding', seen('there'))
    const set = vi.spyOn(fakeBrowser.storage.sync, 'set').mockRejectedValue(new Error('quota'))
    await comeBack()
    await settle()
    expect(puts()).toEqual([])
    expect(server.items.onboarding?.value).toEqual(seen('there'))

    set.mockRestore()
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(server.items.onboarding?.value).toEqual(seen('here', 'there'))
    expect((await synced()).onboarding).toEqual(seen('here', 'there'))
  })
})

describe('when it sends', () => {
  const type = (count: number) => save({ layout: { ...SYNC_LAYOUT, typed: count } })

  it('waits for a second without a change, so typing is one send', async () => {
    await syncedTab()
    for (let count = 1; count <= 12; count += 1) {
      await type(count)
      await vi.advanceTimersByTimeAsync(300)
    }
    expect(puts()).toEqual([])
    await settle()
    expect(sent('layout')).toEqual([{ ...SYNC_LAYOUT, typed: 12 }])
  })

  it('sends at once when the page is left, and only if something waits', async () => {
    const { leave } = await syncedTab()
    await leave()
    expect(server.requests).toEqual([])
    await type(1)
    await leave()
    expect(sent('layout')).toEqual([{ ...SYNC_LAYOUT, typed: 1 }])
    await settle()
    expect(puts()).toHaveLength(1)
  })
})

describe('when it last synced', () => {
  it.each([413, 422])('does not move while an item is refused with a %i', async (status) => {
    const { comeBack, sync } = await syncedTab()
    const { lastSyncedAt } = sync.status
    server.answer = ({ method }) => (method === 'PUT' ? new Response(null, { status }) : undefined)
    await save({ layout: OTHER_LAYOUT })
    await settle()
    await vi.advanceTimersByTimeAsync(MINUTE)
    await comeBack()
    expect(sync.status.lastSyncedAt).toBe(lastSyncedAt)

    up()
    await save({ layout: { ...OTHER_LAYOUT, widgets: [] } })
    await settle()
    expect(sync.status.lastSyncedAt).toBeGreaterThan(lastSyncedAt!)
  })

  it('moves when all that differs is what the account does not keep, or may not have', async () => {
    const { comeBack, sync } = await syncedTab()
    const { lastSyncedAt } = sync.status
    server.answer = ({ path }) =>
      path === '/v1/sync/settings' ? new Response(null, { status: 404 }) : undefined
    await save({ layout: { v: 3, widgets: [] }, settings: DIM_OFF })
    await settle()
    await vi.advanceTimersByTimeAsync(MINUTE)
    await comeBack()
    expect(sync.status.lastSyncedAt).toBeGreaterThan(lastSyncedAt!)
    expect(puts('settings')).toHaveLength(1)
  })
})

describe('versions', () => {
  const newerItems = [
    ['settings', { ...DEFAULT_SETTINGS, v: 2 }],
    ['layout', { future: true, v: 3, widgets: [] }],
    ['onboarding', { dismissed: ['future'], v: 2, welcomed: true }],
  ] as const

  it.each(newerItems)(
    'stores a newer %s from the account, and never sends it',
    async (name, value) => {
      const { comeBack } = await syncedTab({
        layout: SYNC_LAYOUT,
        onboarding: { dismissed: ['future'], welcomed: true },
        settings: DIM_OFF,
      })
      server.put(name, value)
      await comeBack()
      expect((await synced())[name]).toEqual(value)

      await save({ [name]: { ...value, edited: true } })
      await vi.advanceTimersByTimeAsync(MINUTE)
      await comeBack()
      expect(puts()).toEqual([])
      expect((await synced())[name]).toEqual({ ...value, edited: true })
    },
  )

  it.each(newerItems)('leaves a newer %s here alone on a first sign-in', async (name, value) => {
    await save({ [name]: value })
    await signIn()
    await openTab()
    expect(await synced()).toEqual({ [name]: value })
    expect(puts()).toEqual([])
  })

  it.each(['account', 'browser'] as const)(
    'protects a newer Layout that arrived while the question was open and %s is chosen',
    async (choice) => {
      await save({ layout: SYNC_LAYOUT })
      server.put('layout', OTHER_LAYOUT)
      await signIn()
      const { sync } = await openTab()
      const newer = { future: true, v: 3, widgets: [] }
      await save({ layout: newer })
      await sync.choose(choice)
      await settle()

      expect((await synced()).layout).toEqual(newer)
      expect(server.items.layout?.value).toEqual(OTHER_LAYOUT)
      expect(puts()).toEqual([])
    },
  )

  it('takes a newer Layout even when this browser’s page is kept, and leaves nothing pending', async () => {
    const newer = { future: true, v: 3, widgets: [] }
    await save({ layout: SYNC_LAYOUT, settings: DIM_OFF })
    server.put('layout', newer)
    await signIn()
    const { sync } = await openTab()
    await sync.choose('browser')
    await flush()

    expect(await synced()).toEqual({ layout: newer, settings: DIM_OFF })
    expect(await layoutItem.read()).toMatchObject({ newer: true })
    expect(puts('layout')).toEqual([])
    expect(server.items.settings?.value).toEqual(DIM_OFF)
    expect(sync.status).toMatchObject({ lastSyncedAt: expect.any(Number), needsChoice: false })
    const local = await fakeBrowser.storage.local.get(null)
    expect(Object.keys(local).sort()).toEqual(['account', 'entitlement', 'sync', 'sync-choice'])
    expect(local.sync).toMatchObject({ known: contents({ layout: newer, settings: DIM_OFF }) })
    expect((local.sync as SyncRecord).refused.layout).toBeUndefined()
  })

  it('takes a newer Layout when the page that is kept has none of its own', async () => {
    const newer = { future: true, v: 3, widgets: [] }
    await save({ settings: DIM_OFF })
    server.put('layout', newer)
    await signIn()
    const { sync } = await openTab()
    await sync.choose('browser')
    await flush()
    expect(await synced()).toEqual({ layout: newer, settings: DIM_OFF })
    expect(server.items.layout?.value).toEqual(newer)
    expect(sync.status.lastSyncedAt).not.toBeNull()
    const { sync: record } = await fakeBrowser.storage.local.get('sync')
    expect((record as SyncRecord).refused.layout).toBeUndefined()
  })

  it('takes the account’s in place of settings of 0.1.1, which it can never send', async () => {
    const { comeBack } = await syncedTab({ settings: DEFAULT_SETTINGS })
    await save({ settings: { favouriteSites: [], frequency: 'daily' } })
    await settle()
    expect(puts()).toEqual([])
    server.put('settings', DIM_OFF)
    await comeBack()
    expect((await synced()).settings).toEqual(DIM_OFF)
  })

  it('takes the account’s item when it turns out to be newer than the one being sent', async () => {
    await syncedTab()
    const newer = { v: 3, widgets: [] }
    server.put('layout', newer)
    await save({ layout: OTHER_LAYOUT })
    await settle()

    expect(puts('layout')).toHaveLength(1)
    expect((await synced()).layout).toEqual(newer)
  })

  it('never sends an older Layout over a newer one, and puts the newer one back', async () => {
    const newer = { v: 3, widgets: [] }
    const { comeBack } = await syncedTab()
    server.put('layout', newer)
    await comeBack()
    await save({ layout: OTHER_LAYOUT })
    await vi.advanceTimersByTimeAsync(MINUTE)
    await comeBack()

    expect(puts()).toEqual([])
    expect((await synced()).layout).toEqual(newer)
  })
})

describe('failures', () => {
  it('leaves the page alone while the server is down, and sends once it is back', async () => {
    const { comeBack, sync } = await syncedTab()
    const { lastSyncedAt } = sync.status
    down()
    await save({ layout: OTHER_LAYOUT })
    await comeBack()
    expect(await synced()).toEqual({ layout: OTHER_LAYOUT })
    expect(sync.status).toEqual({ lastSyncedAt, needsChoice: false, syncing: false })

    up()
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(server.items.layout?.value).toEqual(OTHER_LAYOUT)
    expect(sync.status.lastSyncedAt).toBeGreaterThan(lastSyncedAt!)
  })

  it('tries again after 1, 2, 4 and 8 minutes, and then every 10', async () => {
    const { comeBack } = await syncedTab()
    down()
    const start = Date.now()
    const tries: number[] = []
    server.answer = () => {
      tries.push(Math.round((Date.now() - start) / MINUTE))
      return new Response(null, { status: 503 })
    }
    await comeBack()
    await vi.advanceTimersByTimeAsync(36 * MINUTE)
    expect(tries).toEqual([0, 1, 3, 7, 15, 25, 35])

    up()
    await vi.advanceTimersByTimeAsync(10 * MINUTE)
    server.requests.length = 0
    await vi.advanceTimersByTimeAsync(60 * MINUTE)
    expect(server.requests).toEqual([])
  })

  it('gives up a request that is never answered, so other tabs are not held back', async () => {
    const timeout = new AbortController()
    const { comeBack } = await syncedTab()
    const other = await openTab()
    await vi.advanceTimersByTimeAsync(MINUTE)
    vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(timeout.signal)
    server.answer = () => new Promise(() => {})
    await comeBack()
    expect(AbortSignal.timeout).toHaveBeenCalledWith(30 * SECOND)
    up()
    await save({ layout: OTHER_LAYOUT })
    await settle()
    expect(puts()).toEqual([])

    other.stop()
    timeout.abort()
    await settle()
    expect(sent('layout')).toEqual([OTHER_LAYOUT])
  })

  it.each([404, 413, 422])(
    'does not send an item again after a %i until it changes',
    async (status) => {
      const { comeBack } = await syncedTab()
      server.answer = ({ method }) =>
        method === 'PUT' ? new Response(null, { status }) : undefined
      await save({ layout: OTHER_LAYOUT })
      await settle()
      for (let turn = 0; turn < 3; turn += 1) {
        await vi.advanceTimersByTimeAsync(20 * MINUTE)
        await comeBack()
      }
      await openTab()
      expect(puts('layout')).toHaveLength(1)

      up()
      const fits = { ...OTHER_LAYOUT, widgets: [] }
      await save({ layout: fits })
      await settle()
      expect(sent('layout')).toEqual([OTHER_LAYOUT, fits])
    },
  )

  it('still sends the other items when one is refused', async () => {
    await syncedTab()
    server.answer = ({ path }) =>
      path === '/v1/sync/layout' ? new Response(null, { status: 422 }) : undefined
    await save({ layout: OTHER_LAYOUT, settings: DIM_OFF })
    await settle()
    expect(server.items.settings?.value).toEqual(DIM_OFF)
  })

  it('waits and tries again when it sends too often', async () => {
    await syncedTab()
    server.answer = ({ method }) =>
      method === 'PUT' ? new Response(null, { status: 429 }) : undefined
    await save({ layout: OTHER_LAYOUT })
    await settle()
    up()
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(server.items.layout?.value).toEqual(OTHER_LAYOUT)
  })
})

describe('stopping', () => {
  /** Everything that would send something, were sync still running. */
  const provoke = async (tab: { comeBack: () => Promise<void> }) => {
    server.requests.length = 0
    await save({ settings: { ...DIM_OFF, provoked: Date.now() } })
    await tab.comeBack()
    await vi.advanceTimersByTimeAsync(60 * MINUTE)
    return server.requests
  }

  it('signs out through the account client on a 401, and stops every request', async () => {
    const tab = await syncedTab()
    server.answer = () => new Response(null, { status: 401 })
    await tab.comeBack()
    expect(gets()).toHaveLength(1)
    expect(await fakeBrowser.storage.local.get('account')).toEqual({})
    expect(tab.account.state).toEqual({ notice: 'signed-out-elsewhere', status: 'signed-out' })
    expect(await provoke(tab)).toEqual([])
    expect((await synced()).layout).toEqual(SYNC_LAYOUT)
  })

  it('stops every request when Firefox’s consent is removed', async () => {
    vi.stubEnv('BROWSER', 'firefox')
    const contains = vi.spyOn(browser.permissions, 'contains').mockResolvedValue(true as never)
    const tab = await syncedTab()
    contains.mockResolvedValue(false as never)
    expect(await provoke(tab)).toEqual([])
  })

  it('stops every request at sign-out, in every tab', async () => {
    const tab = await syncedTab()
    const other = await openTab()
    await tab.account.signOut()
    await settle()
    expect(await provoke(tab)).toEqual([])
    await other.comeBack()
    expect(server.requests).toEqual([])
    expect(other.sync.status.lastSyncedAt).toBeNull()
  })

  it('writes nothing when signed out while a write waits for another save of the item', async () => {
    const tab = await syncedTab()
    server.put('settings', DIM_OFF)
    const releases: (() => void)[] = []
    const holdSettings = () =>
      exclusively('sync:settings', () => new Promise<void>((resolve) => releases.push(resolve)))
    // One save before the sync looks at the item, and one between its look and its write.
    const first = holdSettings()
    await tab.comeBack()
    const second = holdSettings()
    releases[0]!()
    await first
    await flush()
    expect(releases).toHaveLength(2)
    await tab.account.signOut()
    await flush()

    releases[1]!()
    await second
    await settle()
    expect(await synced()).not.toHaveProperty('settings')
  })

  it.each(['GET', 'PUT'])('writes nothing when signed out during a %s', async (method) => {
    const tab = await syncedTab()
    server.put('settings', DIM_OFF)
    const signals: AbortSignal[] = []
    const fetch = server.fetch
    vi.spyOn(server, 'fetch').mockImplementation((input, init) => {
      if (init?.signal) signals.push(init.signal)
      return fetch(input, init)
    })
    let release = () => {}
    server.answer = (request) =>
      request.method === method
        ? new Promise((resolve) => {
            release = () => resolve(undefined)
          })
        : undefined
    if (method === 'GET') await tab.comeBack()
    else {
      await save({ layout: OTHER_LAYOUT })
      await settle()
    }
    await tab.account.signOut()
    await settle()
    expect(signals.at(-1)?.aborted).toBe(true)
    const page = await synced()
    const local = await fakeBrowser.storage.local.get(null)

    release()
    await vi.advanceTimersByTimeAsync(60 * MINUTE)
    expect(await synced()).toEqual(page)
    expect(await fakeBrowser.storage.local.get(null)).toEqual(local)
    expect(page).not.toHaveProperty('settings')
  })

  it.each(['GET', 'PUT'])(
    'writes nothing of a %s that is answered just after sign-out',
    async (method) => {
      const tab = await syncedTab({ settings: DEFAULT_SETTINGS })
      // The answer beats the cancelling: the request itself does not hear of it.
      const { fetch } = server
      let left: unknown
      server.fetch = async (input, init) => {
        const response = await fetch(input, { ...init, signal: undefined })
        if ((init?.method ?? 'GET') === method) {
          await signOut()
          left = await fakeBrowser.storage.local.get(null)
        }
        return response
      }
      if (method === 'GET') server.put('settings', { ...DEFAULT_SETTINGS, font: 'geist' })
      else await save({ settings: DIM_OFF })
      await tab.comeBack()

      const kept = method === 'GET' ? DEFAULT_SETTINGS : DIM_OFF
      expect(await synced()).toEqual({ settings: kept })
      expect(left).toBeDefined()
      expect(await fakeBrowser.storage.local.get(null)).toEqual(left)
    },
  )

  it('writes nothing of an answer that comes once Firefox’s consent is gone', async () => {
    vi.stubEnv('BROWSER', 'firefox')
    const contains = vi.spyOn(browser.permissions, 'contains').mockResolvedValue(true as never)
    const tab = await syncedTab({ settings: DEFAULT_SETTINGS })
    server.put('settings', DIM_OFF)
    server.answer = () => {
      contains.mockResolvedValue(false as never)
      return undefined
    }
    await tab.comeBack()
    expect(gets()).toHaveLength(1)
    expect(await synced()).toEqual({ settings: DEFAULT_SETTINGS })
  })

  it('revokes a token kept from an earlier sign-out as a tab opens, or once it is back online', async () => {
    down()
    await fakeBrowser.storage.local.set({ account: { email: EMAIL, staleToken: 'stale' } })
    const tab = await openTab()
    expect(await fakeBrowser.storage.local.get('account')).not.toEqual({})
    up()
    await tab.comeBack()
    expect(await fakeBrowser.storage.local.get('account')).toEqual({})

    await fakeBrowser.storage.local.set({ account: { email: EMAIL, staleToken: 'stale' } })
    await openTab()
    expect(await fakeBrowser.storage.local.get('account')).toEqual({})
    expect(server.requests.map(({ path }) => path)).toEqual(Array(3).fill('/api/auth/sign-out'))
  })

  it('leaves no request, timer or listener behind when the page stops it', async () => {
    const tab = await syncedTab()
    down()
    await tab.comeBack()
    expect(vi.getTimerCount()).toBe(1)
    tab.stop()
    expect(vi.getTimerCount()).toBe(0)
    up()
    expect(await provoke(tab)).toEqual([])
  })

  it('starts no pass that was waiting when the page stopped it', async () => {
    const tab = await syncedTab()
    let release = () => {}
    server.answer = () =>
      new Promise((resolve) => {
        release = () => resolve(undefined)
      })
    await tab.comeBack()
    await save({ layout: OTHER_LAYOUT })
    await vi.advanceTimersByTimeAsync(MINUTE)
    void tab.comeBack()
    tab.stop()
    up()
    release()
    server.requests.length = 0
    await vi.advanceTimersByTimeAsync(60 * MINUTE)
    expect(server.requests).toEqual([])
    expect(vi.getTimerCount()).toBe(0)

    await tab.sync.choose('account')
    expect(server.requests).toEqual([])
    tabs.push({ stop: tab.sync.start() })
    await flush()
    expect(sent('layout')).toEqual([OTHER_LAYOUT])
  })

  it('writes nothing once the page has stopped it, though the account is the same', async () => {
    const tab = await syncedTab({ settings: DEFAULT_SETTINGS })
    server.put('settings', DIM_OFF)
    const { fetch } = server
    server.fetch = async (input, init) => {
      const response = await fetch(input, { ...init, signal: undefined })
      tab.stop()
      return response
    }
    await tab.comeBack()
    expect(gets()).toHaveLength(1)
    expect(await synced()).toEqual({ settings: DEFAULT_SETTINGS })
  })

  it('makes no request when signed out just before it', async () => {
    const tab = await syncedTab()
    const { set } = fakeBrowser.storage.local
    vi.spyOn(fakeBrowser.storage.local, 'set').mockImplementation(async (items) => {
      await set(items)
      if ('sync' in items) await signOut()
    })
    await tab.comeBack()
    expect(server.requests).toEqual([])
  })

  it('gives up asking whether the device is pending, and lets the next tab go on', async () => {
    const tab = await syncedTab()
    const other = await openTab()
    await vi.advanceTimersByTimeAsync(MINUTE)
    const timeout = new AbortController()
    const real = AbortSignal.timeout.bind(AbortSignal)
    vi.spyOn(AbortSignal, 'timeout')
      .mockImplementationOnce(real)
      .mockReturnValueOnce(timeout.signal)
    server.answer = ({ path }) =>
      path === '/v1/sync'
        ? new Response(null, { status: 403 })
        : path === '/v1/me'
          ? new Promise(() => {})
          : undefined
    await tab.comeBack()
    expect(server.of('GET', '/v1/me')).toHaveLength(1)
    await save({ layout: OTHER_LAYOUT })
    await settle()
    expect(puts()).toEqual([])

    up()
    timeout.abort()
    await flush()
    await other.comeBack()
    expect(sent('layout')).toEqual([OTHER_LAYOUT])
    expect(tab.account.state.status).toBe('signed-out')
  })

  it('stops asking whether the device is pending when the page stops it', async () => {
    const tab = await syncedTab()
    let signal: AbortSignal | null | undefined
    const { fetch } = server
    server.fetch = (input, init) => {
      if (String(input).endsWith('/v1/me')) signal = init?.signal
      return fetch(input, init)
    }
    server.answer = ({ path }) =>
      path === '/v1/me' ? new Promise(() => {}) : new Response(null, { status: 403 })
    await tab.comeBack()
    tab.stop()
    expect(signal?.aborted).toBe(true)
  })

  it('starts when someone signs in in another tab', async () => {
    const tab = await openTab()
    server.put('layout', OTHER_LAYOUT)
    await signIn()
    await settle()
    expect((await synced()).layout).toEqual(OTHER_LAYOUT)
    expect(tab.sync.status.lastSyncedAt).not.toBeNull()
  })

  it('waits for a pending device, and starts when a place is freed', async () => {
    let pending = true
    server.answer = ({ method, path }) => {
      if (path === '/v1/me') return Response.json({ email: EMAIL, pending })
      if (path === '/v1/devices') return Response.json({ devices: [{ id: 'old' }], pending })
      if (method === 'DELETE') {
        pending = false
        return new Response(null, { status: 204 })
      }
      return pending ? Response.json({ error: 'device_limit' }, { status: 403 }) : undefined
    }
    server.put('layout', OTHER_LAYOUT)
    await signIn()
    const tab = await openTab()
    expect(tab.account.state.status).toBe('pending-device')
    expect(await provoke(tab)).toEqual([])
    await fakeBrowser.storage.sync.clear()

    await tab.account.removeDevice('old')
    await settle()
    expect((await synced()).layout).toEqual(OTHER_LAYOUT)
  })
})

describe('the status', () => {
  it('keeps when it last synced across tabs, and is empty before the first time', async () => {
    down()
    await signIn()
    const first = await openTab()
    expect(first.sync.status.lastSyncedAt).toBeNull()

    up()
    await vi.advanceTimersByTimeAsync(MINUTE)
    const { lastSyncedAt } = first.sync.status
    expect(lastSyncedAt).not.toBeNull()
    down()
    const second = await openTab()
    expect(second.sync.status.lastSyncedAt).toBe(lastSyncedAt)
  })
})
