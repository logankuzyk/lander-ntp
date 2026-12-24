import { act, render, renderHook, waitFor } from '@testing-library/preact'
import { h } from 'preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { browser } from 'wxt/browser'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { account } from '@/account/account'
import { favouritesItem } from '@/backdrop/favourites'
import { includeOwnPhotos, PHOTO_CHOICES } from '@/backdrop/photoChoice'
import { backgroundItem, DEFAULT_BACKGROUND } from '@/backdrop/storage'
import { useBackground } from '@/backdrop/useBackground'
import { useFavourites } from '@/backdrop/useFavourites'
import { EXAMPLE_LAYOUT_JSON, exampleLayout } from '@/layout/fixtures'
import { checkLayout } from '@/layout/slots'
import { deriveLayout } from '@/layout/slots'
import {
  add,
  move as moveWidget,
  remove as removeWidget,
  restore as restoreWidget,
  setOptions,
  setSize as setWidgetSize,
  storedLayout,
} from '@/layout/slots'
import type { Layout } from '@/layout/slots'
import { layoutItem } from '@/layout/storage'
import { useLayout } from '@/layout/useLayout'
import { answerWelcome } from '@/onboarding/answerWelcome'
import { MARKS, NEWS } from '@/onboarding/callouts'
import { dismissNews } from '@/onboarding/dismissNews'
import { recordInstall } from '@/onboarding/install'
import { signInInviteItem, watchInviteChanges } from '@/onboarding/signInInvite'
import { type Onboarding, onboardingItem } from '@/onboarding/storage'
import { recordSeen } from '@/onboarding/useSeen'
import { MANIFEST_CACHE_SHAPE, manifestCache, photoState } from '@/photos/storage'
import { usePhotoRotation } from '@/photos/usePhotoRotation'
import { deleteIcon, saveIcon } from '@/quickDial/iconStorage'
import { releaseIcon } from '@/quickDial/unusedIcons'
import { DEFAULT_SETTINGS, type Settings } from '@/settings/schema'
import { settingsItem } from '@/settings/storage'
import { useStorageItem } from '@/settings/useStorageItem'
import { createWriteQueue } from '@/storage/writeQueue'
import { startSync, syncClient } from '@/sync/client'
import { syncedItems } from '@/sync/items'
import { contents } from '@/sync/planning'
import { syncedShapes } from '@/sync/shapes'
import { SYNC_LAYOUT } from '@/sync/shapes/fixtures'
import { fakeAccountServer } from '@/test/accountServer'
import { makeManifest, makePhoto } from '@/test/fixtures'
import { weatherDefinition } from '@/widgets/Weather/definition'
import type { DefinitionOf } from '@/widgetSystem/definition'
import { writeOptions } from '@/widgetSystem/options'

import { asV023, saveLikeV023 } from './compat'
import {
  readFrozenAccount,
  readFrozenEdit,
  readFrozenLayout,
  readFrozenOnboarding,
  readFrozenSettings,
  readFrozenSync,
  readFrozenSyncChoice,
} from './frozenReaders'
import {
  read030,
  readBackground030,
  readFavourites030,
  readIcon030,
  readOnboarding030,
  saveFont030,
} from './v0.3.0'

const asV030 = (raw: Record<string, unknown>) => {
  const settings = raw.settings ?? DEFAULT_SETTINGS
  const layout = raw.layout ?? { v: 2, widgets: [] }
  const read = read030(settings, layout)
  expect(read.settings).toEqual({ v: 1, ...(settings as Record<string, unknown>) })
  expect(read.sizes).toHaveLength((layout as { widgets: unknown[] }).widgets.length)
  // It has to draw each of these as it is stored, and not in a default's place.
  if (raw.background !== undefined) {
    expect(readBackground030(raw.background)).toEqual(raw.background)
  }
  if (raw.favourites !== undefined) {
    expect(readFavourites030(raw.favourites)).toEqual(raw.favourites)
  }
  for (const [name, icon] of Object.entries(raw)) {
    if (name.startsWith('icon:')) expect(readIcon030(icon)).toBe((icon as { data: string }).data)
  }
}

const json = (value: unknown) =>
  new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })

const login = () => json({ token: 'account-token', user: { email: 'person@example.com' } })
const signedIn = () => json({ email: 'person@example.com', pending: false })
const EMAIL = 'person@example.com'

/** Runs the page's own sync against an account that holds `items`, until it has agreed with it. */
const syncWith = async (items: Record<string, unknown>, answer?: () => Promise<void>) => {
  const server = fakeAccountServer({ email: EMAIL })
  for (const [name, value] of Object.entries(items)) {
    if (name.startsWith('icon:')) server.putIcon(name, value)
    else server.put(name, value)
  }
  vi.stubGlobal('fetch', server.fetch)
  await browser.storage.local.set({ account: { email: EMAIL, token: 'token' } })
  const stop = startSync()
  try {
    await answer?.()
    await vi.waitFor(() => expect(syncClient.status.lastSyncedAt).not.toBeNull())
  } finally {
    stop()
    vi.unstubAllGlobals()
  }
  return server
}

const choosing = (choice: 'account' | 'browser') => async () => {
  await vi.waitFor(() => expect(syncClient.status.needsChoice).toBe(true))
  await syncClient.choose(choice)
}

/** Pulls into a browser whose first sign-in is behind it, and which last agreed with the account. */
const pullFromAccount = async (items: Record<string, unknown>) => {
  await browser.storage.local.set({
    sync: { email: EMAIL, known: contents(await syncedItems.read()), refused: {}, v: 1 },
    'sync-choice': { email: EMAIL, state: 'complete', v: 1 },
  })
  await syncWith({ ...(await syncedItems.read()), ...items })
}

const COLOUR = { colour: '#123456', favouritesOnly: false, future: true, kind: 'colour', v: 1 }
const FAVOURITES = { future: true, ids: ['photo-2', 'photo-1'], v: 1 }
const ICON = { data: 'data:image/webp;base64,YQ==', future: true, v: 1 }
const DIAL_LAYOUT = {
  v: 2,
  widgets: [
    { id: 'dial', options: { icon: 'abcdefgh' }, slot: 'bottom-centre', type: 'quick-dial' },
  ],
}

const syncWrites: { assert: () => Promise<void>; commit: () => Promise<void>; name: string }[] = [
  {
    assert: async () => {
      expect(syncedShapes.settings.check(await readFrozenSettings())).toEqual({ ok: true, v: 1 })
      expect(await readFrozenSettings()).toMatchObject({ dim: false, v: 1 })
      expect(await readFrozenLayout()).toEqual(exampleLayout())
      expect(syncedShapes.onboarding.check(await readFrozenOnboarding())).toEqual({
        ok: true,
        v: 1,
      })
      expect(await readFrozenOnboarding()).toEqual({
        dismissed: ['browser-callout', 'account-callout'],
        futureAccount: { kept: true },
        futureBrowser: { kept: true },
        welcomed: true,
      })
      expect(await readFrozenSyncChoice()).toEqual({ email: EMAIL, state: 'complete' })
      expect(await readFrozenSync()).toMatchObject({
        email: EMAIL,
        known: contents(await syncedItems.read()),
      })
    },
    commit: async () => {
      await browser.storage.sync.set({
        layout: exampleLayout(),
        onboarding: {
          dismissed: ['browser-callout'],
          futureBrowser: { kept: true },
          welcomed: false,
        },
        settings: { ...DEFAULT_SETTINGS, dim: false },
      })
      await syncWith(
        {
          layout: { v: 2, widgets: [] },
          onboarding: {
            dismissed: ['account-callout'],
            futureAccount: { kept: true },
            v: 1,
            welcomed: true,
          },
          settings: { ...DEFAULT_SETTINGS, font: 'geist' },
        },
        choosing('browser'),
      )
    },
    name: 'sync:onboarding, local:sync and local:sync-choice from a browser choice',
  },
  {
    assert: async () => {
      expect(await readFrozenSyncChoice()).toEqual({ email: EMAIL, state: 'needs-choice' })
      expect(await readFrozenSync()).toMatchObject({ email: EMAIL, known: {} })
      expect(await readFrozenLayout()).toEqual(exampleLayout())
      expect(await readFrozenSettings()).toMatchObject({ dim: false })
    },
    commit: async () => {
      await browser.storage.sync.set({ layout: exampleLayout() })
      await settingsItem.setValue({ ...DEFAULT_SETTINGS, dim: false })
      vi.stubGlobal('fetch', () =>
        Promise.resolve(
          json({
            items: { settings: { v: 1, value: { ...DEFAULT_SETTINGS, font: 'geist' } } },
            rev: 1,
          }),
        ),
      )
      await browser.storage.local.set({ account: { email: EMAIL, token: 'token' } })
      const stop = startSync()
      await vi.waitFor(() => expect(syncClient.status.needsChoice).toBe(true))
      stop()
    },
    name: 'local:sync and local:sync-choice from a first-sign-in pause',
  },
  {
    assert: async () => {
      expect(await readFrozenLayout()).toEqual({ v: 2, widgets: [] })
      expect(await readFrozenSettings()).toMatchObject({ font: 'geist', v: 1 })
      expect(await readFrozenSyncChoice()).toEqual({ email: EMAIL, state: 'complete' })
    },
    commit: async () => {
      await browser.storage.sync.set({
        layout: exampleLayout(),
        settings: { ...DEFAULT_SETTINGS, dim: false },
      })
      await syncWith(
        {
          layout: { v: 2, widgets: [] },
          settings: { ...DEFAULT_SETTINGS, font: 'geist' },
        },
        choosing('account'),
      )
    },
    name: 'sync:layout, sync:settings and local:sync-choice from an account choice',
  },
  {
    assert: async () => {
      expect(await readFrozenLayout()).toEqual(exampleLayout())
      expect(await readFrozenSettings()).toEqual(DEFAULT_SETTINGS)
    },
    commit: async () => {
      await browser.storage.sync.set({
        layout: exampleLayout(),
        settings: { ...DEFAULT_SETTINGS, dim: false },
      })
      // An account with no Layout, and then one with no settings.
      await syncWith({ settings: { ...DEFAULT_SETTINGS, font: 'geist' } }, choosing('account'))
      expect(await readFrozenLayout()).toBeNull()
      await browser.storage.local.clear()
      await syncWith({ layout: exampleLayout() }, choosing('account'))
    },
    name: 'sync:layout taken away and sync:settings back to the defaults from an account choice',
  },
  {
    assert: async () => {
      expect(await readFrozenLayout()).toEqual({ v: 2, widgets: [] })
      expect(await readFrozenSettings()).toEqual(DEFAULT_SETTINGS)
    },
    commit: async () => {
      await settingsItem.setValue(DEFAULT_SETTINGS)
      await syncWith({ layout: { v: 2, widgets: [] } })
    },
    name: 'sync:layout download on an unarranged first sign-in',
  },
  {
    assert: async () => {
      expect(await readFrozenLayout()).toEqual(exampleLayout())
      expect(await readFrozenSync()).toMatchObject({
        known: contents({ layout: exampleLayout() }),
        lastSyncedAt: expect.any(Number),
      })
    },
    commit: async () => {
      await pullFromAccount({})
      await browser.storage.sync.set({ layout: exampleLayout() })
      const server = await syncWith({})
      expect(server.items.layout?.value).toEqual(exampleLayout())
    },
    name: 'local:sync from sending a change',
  },
  {
    assert: async () => {
      expect(await readFrozenLayout()).toEqual(exampleLayout())
      expect(await readFrozenSync()).toMatchObject({
        refused: contents({ layout: exampleLayout() }),
      })
    },
    commit: async () => {
      await pullFromAccount({})
      await browser.storage.sync.set({ layout: exampleLayout() })
      const server = fakeAccountServer({ email: EMAIL })
      server.answer = ({ method }) =>
        method === 'PUT' ? new Response(null, { status: 422 }) : undefined
      vi.stubGlobal('fetch', server.fetch)
      const stop = startSync()
      await vi.waitFor(async () =>
        expect((await readFrozenSync())?.refused).toHaveProperty('layout'),
      )
      stop()
    },
    name: 'local:sync from an item the server refuses',
  },
  {
    assert: async () => {
      expect(await readFrozenSettings()).toMatchObject({ font: 'geist', v: 1 })
      expect(await readFrozenEdit('settings')).toMatchObject({
        content: contents(await syncedItems.read()).settings,
        email: EMAIL,
        id: expect.any(String),
        replaced: [expect.stringMatching(/^[0-9a-f]{64}$/)],
      })
    },
    commit: async () => {
      await pullFromAccount({ settings: DEFAULT_SETTINGS })
      vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')))
      const stop = startSync()
      await settingsItem.setValue({ ...DEFAULT_SETTINGS, dim: false })
      await settingsItem.setValue({ ...DEFAULT_SETTINGS, font: 'geist' })
      stop()
    },
    name: 'local:sync-edit from saves of the page that were not sent yet',
  },
  {
    assert: async () => {
      expect(await browser.storage.sync.get(null)).toEqual({
        background: COLOUR,
        favourites: FAVOURITES,
        'icon:abcdefgh': ICON,
        layout: DIAL_LAYOUT,
      })
      expect(await readFrozenSync()).toMatchObject({
        icons: ['abcdefgh'],
        known: contents(await syncedItems.read()),
      })
    },
    commit: () =>
      pullFromAccount({
        background: COLOUR,
        favourites: FAVOURITES,
        'icon:abcdefgh': ICON,
        layout: DIAL_LAYOUT,
      }),
    name: 'sync:background, sync:favourites, sync:icon and local:sync from a pull',
  },
  {
    assert: async () => {
      expect(await browser.storage.sync.get(null)).toEqual({ layout: exampleLayout() })
    },
    commit: async () => {
      await browser.storage.sync.set({ background: COLOUR, favourites: FAVOURITES })
      await syncWith({ layout: exampleLayout() }, choosing('account'))
    },
    name: 'sync:background and sync:favourites taken away from an account choice',
  },
  {
    assert: async () => {
      expect(await readFrozenSync()).toMatchObject({
        icons: [],
        known: contents({ layout: DIAL_LAYOUT }),
        refusedIcons: { abcdefgh: expect.any(String) },
      })
    },
    commit: async () => {
      await pullFromAccount({})
      await browser.storage.sync.set({ 'icon:abcdefgh': ICON, layout: DIAL_LAYOUT })
      const server = fakeAccountServer({ email: EMAIL })
      server.answer = ({ method, path }) =>
        method === 'PUT' && path.startsWith('/v1/sync/icon:')
          ? new Response(null, { status: 409 })
          : undefined
      vi.stubGlobal('fetch', server.fetch)
      const stop = startSync()
      await vi.waitFor(async () => expect((await readFrozenSync())?.known).toHaveProperty('layout'))
      stop()
    },
    name: 'local:sync from an icon the server refuses',
  },
  {
    assert: async () => {
      expect(await readFrozenEdit('background')).toMatchObject({ replaced: [] })
      expect(await readFrozenEdit('favourites')).toMatchObject({ replaced: [] })
      expect((await browser.storage.local.get('unusedIcons')).unusedIcons).toEqual({ abcdefgh: 0 })
    },
    commit: async () => {
      await pullFromAccount({ 'icon:abcdefgh': ICON, layout: DIAL_LAYOUT })
      vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')))
      const stop = startSync()
      await backgroundItem.setValue({ ...DEFAULT_BACKGROUND, kind: 'colour' })
      await favouritesItem.setValue({ ids: ['photo-1'], v: 1 })
      await browser.storage.sync.set({ layout: { v: 2, widgets: [] } })
      await releaseIcon('abcdefgh')
      stop()
    },
    name: 'local:sync-edit of a background and favourites, and local:unusedIcons of an icon let go of',
  },
]

const writes: {
  commit: () => Promise<void>
  expected: { email: string; token: string } | null
  expectedStaleToken?: string
  name: string
}[] = [
  {
    commit: async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>().mockResolvedValueOnce(login()).mockResolvedValueOnce(signedIn()),
      )
      await account.verify('person@example.com', '123456')
    },
    expected: { email: 'person@example.com', token: 'account-token' },
    name: 'local:account from verify',
  },
  {
    commit: async () => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn<typeof fetch>()
          .mockResolvedValueOnce(login())
          .mockResolvedValueOnce(signedIn())
          .mockResolvedValueOnce(new Response(null, { status: 204 })),
      )
      await account.verify('person@example.com', '123456')
      await account.signOut()
    },
    expected: null,
    name: 'local:account from successful signOut',
  },
  {
    commit: async () => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn<typeof fetch>()
          .mockResolvedValueOnce(login())
          .mockResolvedValueOnce(signedIn())
          .mockResolvedValueOnce(new Response(null, { status: 204 })),
      )
      await account.verify('person@example.com', '123456')
      await account.deleteAccount()
    },
    expected: null,
    name: 'local:account clear after deleteAccount',
  },
  {
    commit: async () => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn<typeof fetch>()
          .mockResolvedValueOnce(login())
          .mockResolvedValueOnce(signedIn())
          .mockResolvedValueOnce(
            json({
              devices: [
                {
                  browser: 'Firefox',
                  createdAt: '2026-10-01T00:00:00.000Z',
                  current: true,
                  id: 'current-device',
                  lastUsedAt: '2026-10-01T00:00:00.000Z',
                  os: 'Linux',
                },
              ],
              limit: 3,
              pending: false,
            }),
          )
          .mockResolvedValueOnce(new Response(null, { status: 204 })),
      )
      await account.verify('person@example.com', '123456')
      await account.devices()
      await account.removeDevice('current-device')
    },
    expected: null,
    name: 'local:account clear after current device removal',
  },
  {
    commit: async () => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn<typeof fetch>()
          .mockResolvedValueOnce(login())
          .mockResolvedValueOnce(signedIn())
          .mockRejectedValueOnce(new TypeError('offline')),
      )
      await account.verify('person@example.com', '123456')
      await account.signOut()
    },
    expected: null,
    expectedStaleToken: 'account-token',
    name: 'local:account stale token from unavailable signOut',
  },
  {
    commit: async () => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn<typeof fetch>()
          .mockResolvedValueOnce(login())
          .mockResolvedValueOnce(
            new Response(JSON.stringify({ error: 'signed_out' }), { status: 401 }),
          ),
      )
      await account.verify('person@example.com', '123456')
    },
    expected: null,
    name: 'local:account clear after 401',
  },
  {
    commit: async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>().mockResolvedValueOnce(login()).mockResolvedValueOnce(signedIn()),
      )
      await account.verify('person@example.com', '123456')
      vi.stubEnv('BROWSER', 'firefox')
      vi.spyOn(browser.permissions, 'contains').mockResolvedValue(false as never)
      await account.initialize()
    },
    expected: null,
    expectedStaleToken: 'account-token',
    name: 'local:account stale token after consent withdrawal',
  },
]

describe('stored account compatibility', () => {
  beforeEach(async () => {
    await browser.storage.local.clear()
    await browser.storage.sync.clear()
    vi.stubEnv('BROWSER', 'chrome')
    vi.spyOn(browser.permissions, 'contains').mockResolvedValue(true as never)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it.each(writes)(
    '$name remains readable by the frozen reader',
    async ({ commit, expected, expectedStaleToken }) => {
      await commit()

      expect(await readFrozenAccount()).toEqual(expected)
      if (expectedStaleToken) {
        expect((await browser.storage.local.get('account')).account).toEqual({
          email: 'person@example.com',
          staleToken: expectedStaleToken,
        })
      }
      asV030(await fakeBrowser.storage.sync.get(null))
    },
  )

  it.each(syncWrites)('$name remains readable by frozen readers', async ({ assert, commit }) => {
    await commit()
    await assert()
    const raw = await fakeBrowser.storage.sync.get(null)
    if (raw.onboarding !== undefined) expect(raw.onboarding).not.toHaveProperty('v')
    asV030(raw)
    const { fellBack, onboarding, settings } = await asV023(raw)
    expect(fellBack).toBe(false)
    if (raw.settings !== undefined) expect(settings).toEqual(raw.settings)
    if (raw.onboarding !== undefined) {
      expect(onboarding).toMatchObject({
        dismissed: (raw.onboarding as Onboarding).dismissed,
        welcomed: (raw.onboarding as Onboarding).welcomed,
      })
    }
  })
})

/** Every new synced item write goes through the page hook and leaves the released settings alone. */
const PHASE_3_SYNC_ITEM_WRITES: {
  /** For a write that takes the item away. */
  isGone?: boolean
  key: string
  name: string
  write: () => Promise<string | void>
}[] = [
  {
    key: 'icon:',
    name: 'save an uploaded Quick dial icon as an item of its own',
    write: async () => `icon:${await saveIcon('data:image/webp;base64,YQ==')}`,
  },
  {
    isGone: true,
    key: 'icon:abcdefgh',
    name: 'delete a Quick dial icon nothing refers to any more',
    write: async () => {
      await fakeBrowser.storage.sync.set({
        'icon:abcdefgh': { data: 'data:image/webp;base64,YQ==', v: 1 },
      })
      await deleteIcon('abcdefgh')
    },
  },
  {
    key: 'background',
    name: 'save Background only through its page commit path',
    write: async () => {
      let commit = (_value: typeof DEFAULT_BACKGROUND) => {}
      function Commit() {
        const item = useBackground()
        commit = item.set
        return h('output', null, String(item.loaded))
      }
      const page = render(h(Commit, null))
      await waitFor(() => expect(page.container.textContent).toBe('true'))
      await act(async () => commit({ ...DEFAULT_BACKGROUND, favouritesOnly: true }))
      await waitFor(async () =>
        expect((await fakeBrowser.storage.sync.get('background')).background).toMatchObject({
          favouritesOnly: true,
        }),
      )
    },
  },
  {
    key: 'favourites',
    name: 'save favourites through their commit path',
    write: async () => {
      let commit = (_value: { ids: string[]; v: 1 }) => {}
      function Commit() {
        const item = useFavourites()
        commit = item.set
        return h('output', null, String(item.loaded))
      }
      const page = render(h(Commit, null))
      await waitFor(() => expect(page.container.textContent).toBe('true'))
      await act(async () => commit({ ids: ['photo-1'], v: 1 }))
      await waitFor(async () =>
        expect((await fakeBrowser.storage.sync.get('favourites')).favourites).toEqual({
          ids: ['photo-1'],
          v: 1,
        }),
      )
    },
  },
]

describe('phase 3 synced item writes', () => {
  it.each(PHASE_3_SYNC_ITEM_WRITES)('$name', async ({ isGone = false, key, write }) => {
    await fakeBrowser.storage.sync.clear()
    await settingsItem.setValue(SEED)
    const settingsBefore = JSON.stringify((await fakeBrowser.storage.sync.get('settings')).settings)

    const writtenKey = (await write()) ?? key
    const stored = await fakeBrowser.storage.sync.get(null)

    const present = Object.keys(stored).some(
      (itemKey) => itemKey === writtenKey || itemKey.startsWith(writtenKey),
    )
    expect(present).toBe(!isGone)
    expect(JSON.stringify(stored.settings)).toBe(settingsBefore)
    asV030(stored)
    expect((await asV023(stored)).settings).toEqual(stored.settings)
  })
})

/** What a v0.2.3 device wrote: the shape the frozen reader accepts as it stands. */
const SETTINGS_0_2_3 = {
  clock: { enabled: true, hour12: false, showDate: true, showSeconds: false },
  dim: false,
  font: 'geist',
  photos: { frequency: '1h', mode: 'pinned', pinnedId: 'p1', tags: ['coast'] },
  weather: {
    enabled: true,
    fields: [
      { id: 'highLow', shown: true },
      { id: 'location', shown: true },
      { id: 'sun', shown: false },
      { id: 'condition', shown: true },
      { id: 'feelsLike', shown: false },
    ],
    followDevice: false,
    place: { latitude: 48.4284, longitude: -123.3656, name: 'Victoria' },
    unit: 'celsius',
  },
}

describe('the frozen v0.2.3 reader (the four cases LR-15 ran)', () => {
  it('reads settings that carry a top-level `v` unchanged', async () => {
    const proposed = { ...SETTINGS_0_2_3, v: 1 }

    const { fellBack, settings } = await asV023({ settings: proposed })

    expect(fellBack).toBe(false)
    expect(settings).toEqual(proposed)
  })

  it('keeps `v` when v0.2.3 saves a change of its own', async () => {
    const after = await saveLikeV023({ settings: { ...SETTINGS_0_2_3, v: 1 } }, { font: 'system' })

    expect(after.settings).toEqual({ ...SETTINGS_0_2_3, font: 'system', v: 1 })
  })

  it('falls back to the defaults when `clock` is missing', async () => {
    const withoutClock = Object.fromEntries(
      Object.entries(SETTINGS_0_2_3).filter(([key]) => key !== 'clock'),
    )

    const { fellBack, settings } = await asV023({ settings: withoutClock })

    expect(fellBack).toBe(true)
    expect(settings.clock.enabled).toBe(true)
    expect(settings.font).toBe('system')
  })

  it('falls back to the defaults for a `weather.unit` it does not know', async () => {
    const kelvin = { ...SETTINGS_0_2_3, weather: { ...SETTINGS_0_2_3.weather, unit: 'kelvin' } }

    const { fellBack, settings } = await asV023({ settings: kelvin })

    expect(fellBack).toBe(true)
    expect(settings.weather.enabled).toBe(false)
    expect(settings.font).toBe('system')
  })

  it('drops a key added inside `clock` without falling back', async () => {
    const extra = { ...SETTINGS_0_2_3, clock: { ...SETTINGS_0_2_3.clock, layoutHint: 'x' } }

    const { fellBack, settings } = await asV023({ settings: extra })

    expect(fellBack).toBe(false)
    expect(settings.clock).toEqual(SETTINGS_0_2_3.clock)
    expect(settings.font).toBe('geist')
  })
})

/**
 * What a device on the real, current code has stored before a row's write: not the defaults, so
 * that a write which resets the photo, the font or the dim shows up.
 */
const SEED: Settings = {
  ...DEFAULT_SETTINGS,
  dim: false,
  font: 'geist',
  photos: { frequency: '1h', mode: 'pinned', pinnedId: 'p1', tags: ['coast'] },
}

const SEED_ONBOARDING: Onboarding = { dismissed: ['weather'], welcomed: false }

/** Something both a person and the reader can tell a place from the defaults by. */
const VICTORIA = { latitude: 48.4284, longitude: -123.3656, name: 'Victoria' }

const changeSettings = (change: (settings: Settings) => Settings) => async () =>
  settingsItem.setValue(change(await settingsItem.getValue()))

/** The stored Layout of LR-15's example, through the real item: a Clock and a Weather. */
const storeExampleLayout = async (): Promise<Layout> => {
  await layoutItem.setValue(checkLayout(exampleLayout()))
  const layout = await layoutItem.getValue()
  if (!layout) throw new Error('the Layout was not stored')
  return layout
}

/** The Layout the real item reads back, with `change` made to it, stored through the item. */
const changeLayout = (change: (layout: Layout) => Layout) => async () => {
  await layoutItem.setValue(change(await storeExampleLayout()))
}

/** Commits a Layout through the same hook the page uses. */
async function commitThroughPage(
  next: Layout,
  type: string,
  settings: Settings = DEFAULT_SETTINGS,
): Promise<void> {
  const page = {} as ReturnType<typeof useLayout>
  function Probe() {
    Object.assign(page, useLayout(settings))
    return null
  }
  const { unmount } = render(h(Probe, {}))
  await waitFor(() => expect(page.loaded).toBe(true))
  await act(async () => {
    page.commit(next)
  })
  await waitFor(async () => {
    const { layout } = await fakeBrowser.storage.sync.get('layout')
    expect(
      (layout as { widgets?: { type?: string }[] } | undefined)?.widgets?.some(
        (widget) => widget.type === type,
      ),
    ).toBe(true)
  })
  act(() => unmount())
}

/** Changes a Widget size, then commits it through useLayout for the frozen-reader table. */
const sizeWidgetThroughPage = async () => {
  await fakeBrowser.storage.sync.clear()
  await settingsItem.setValue(SEED)
  await onboardingItem.setValue(SEED_ONBOARDING)
  const layout = await storeExampleLayout()
  const clock = clockOf(layout)
  const changed = setWidgetSize({ layout, readOnly: false }, clock.id, 'L')
  if (!changed.ok || changed.layout === layout) throw new Error('the Clock size did not change')
  await commitThroughPage(changed.layout, 'clock')
}

const PHASE_3_WRITES = [
  {
    expectedChangedKeys: ['settings'],
    expectedSettings: {
      ...SEED,
      photos: { ...SEED.photos, frequency: 'daily', mode: 'cycle' },
    },
    expectedType: undefined,
    name: 'resuming cycling after choosing a photo uses the settings commit path',
    write: async () => {
      await fakeBrowser.storage.sync.clear()
      await settingsItem.setValue({
        ...SEED,
        photos: { ...SEED.photos, frequency: 'daily', mode: 'pinned', pinnedId: 'a' },
      })
      await onboardingItem.setValue(SEED_ONBOARDING)
      const before = await fakeBrowser.storage.sync.get(null)
      let commit: (value: Settings) => Promise<void> = async () => undefined
      function Probe() {
        const [, setValue, loaded] = useStorageItem(settingsItem)
        commit = async (value) => {
          await setValue(value)
        }
        return h('output', null, String(loaded))
      }
      const page = render(h(Probe, {}))
      await waitFor(() => expect(page.container.textContent).toBe('true'))
      await act(async () =>
        commit({ ...SEED, photos: { ...SEED.photos, frequency: 'daily', mode: 'cycle' } }),
      )
      await waitFor(async () => expect((await settingsItem.getValue()).photos.mode).toBe('cycle'))
      return { after: await fakeBrowser.storage.sync.get(null), before }
    },
  },
  {
    expectedChangedKeys: [],
    expectedSettings: undefined,
    expectedType: undefined,
    name: 'pick a gallery photo through rotation; only local photo state changes',
    write: async () => {
      await fakeBrowser.storage.sync.clear()
      await settingsItem.setValue(SEED)
      await onboardingItem.setValue(SEED_ONBOARDING)
      await manifestCache.setValue({
        data: makeManifest([makePhoto('a'), makePhoto('b')]),
        etag: null,
        fetchedAt: Date.now(),
        shape: MANIFEST_CACHE_SHAPE,
      })
      await photoState.setValue({ bag: ['b'], currentId: 'a', shownAt: Date.now() })
      const before = await fakeBrowser.storage.sync.get(null)
      const { result } = renderHook(() => usePhotoRotation(SEED.photos))
      await waitFor(() => expect(result.current.photo?.id).toBe('a'))
      await act(async () => void (await result.current.select('b')))
      await waitFor(async () => expect((await photoState.getValue())?.currentId).toBe('b'))
      return { after: await fakeBrowser.storage.sync.get(null), before }
    },
  },
  {
    expectedChangedKeys: ['background'],
    expectedOnboarding: undefined,
    expectedSettings: undefined,
    expectedType: undefined,
    name: 'choose a background through its page hook; v0.2.3 settings stay byte-equal',
    write: async () => {
      await settingsItem.setValue(SEED)
      await onboardingItem.setValue(SEED_ONBOARDING)
      const before = await fakeBrowser.storage.sync.get(null)
      const settingsWrite = vi.spyOn(settingsItem, 'setValue')
      let commit = (_value: typeof DEFAULT_BACKGROUND) => {}
      function Commit() {
        const item = useBackground()
        commit = item.set
        return h('output', null, String(item.loaded))
      }
      const page = render(h(Commit, null))
      await waitFor(() => expect(page.container.textContent).toBe('true'))
      await act(async () => commit({ ...DEFAULT_BACKGROUND, colour: '#123456', kind: 'colour' }))
      await waitFor(async () =>
        expect((await fakeBrowser.storage.sync.get('background')).background).toMatchObject({
          colour: '#123456',
          kind: 'colour',
          v: 1,
        }),
      )
      expect(settingsWrite).not.toHaveBeenCalled()
      settingsWrite.mockRestore()
      return { after: await fakeBrowser.storage.sync.get(null), before }
    },
  },
  {
    expectedChangedKeys: ['layout'],
    expectedOnboarding: undefined,
    expectedSettings: undefined,
    expectedType: 'analog-clock',
    name: 'adding an Analog clock writes sync:layout only through the page commit path',
    write: async () => {
      await settingsItem.setValue(SEED)
      await onboardingItem.setValue(SEED_ONBOARDING)
      const layout = await storeExampleLayout()
      const before = await fakeBrowser.storage.sync.get(null)
      const added = add({ layout, readOnly: false }, 'analog-clock', () => true)
      if (!added.ok) throw new Error(`the add was refused: ${added.reason}`)
      await commitThroughPage(added.layout, 'analog-clock')
      return { after: await fakeBrowser.storage.sync.get(null), before }
    },
  },
  {
    expectedChangedKeys: ['layout'],
    expectedOnboarding: undefined,
    expectedSettings: undefined,
    expectedType: 'date',
    name: 'adding a Date writes sync:layout only through the page commit path',
    write: async () => {
      await settingsItem.setValue(SEED)
      await onboardingItem.setValue(SEED_ONBOARDING)
      const layout = await storeExampleLayout()
      const before = await fakeBrowser.storage.sync.get(null)
      const added = add({ layout, readOnly: false }, 'date', () => true)
      if (!added.ok) throw new Error(`the add was refused: ${added.reason}`)
      await commitThroughPage(added.layout, 'date')
      return { after: await fakeBrowser.storage.sync.get(null), before }
    },
  },
  {
    expectedChangedKeys: ['layout'],
    expectedOnboarding: undefined,
    expectedSettings: undefined,
    expectedType: 'bookmarks',
    name: 'adding Bookmarks writes sync:layout only through the page commit path',
    write: async () => {
      await settingsItem.setValue(SEED)
      await onboardingItem.setValue(SEED_ONBOARDING)
      const layout = await storeExampleLayout()
      const before = await fakeBrowser.storage.sync.get(null)
      const added = add({ layout, readOnly: false }, 'bookmarks', () => true)
      if (!added.ok) throw new Error(`the add was refused: ${added.reason}`)
      await commitThroughPage(added.layout, 'bookmarks')
      return { after: await fakeBrowser.storage.sync.get(null), before }
    },
  },
  {
    expectedChangedKeys: ['onboarding'],
    expectedOnboarding: {
      dismissed: [...SEED_ONBOARDING.dismissed, 'layout'],
      welcomed: SEED_ONBOARDING.welcomed,
    },
    expectedType: undefined,
    name: 'dismiss the 0.3.0 note through onboarding; v0.2.3 keeps every field and id',
    write: async () => {
      await settingsItem.setValue(SEED)
      await onboardingItem.setValue(SEED_ONBOARDING)
      const before = await fakeBrowser.storage.sync.get(null)
      const note = NEWS.find(({ id }) => id === 'layout')
      if (!note) throw new Error('the news has the 0.3.0 update note')
      await changeOnboarding((record) => dismissNews(record, note.id))()
      return { after: await fakeBrowser.storage.sync.get(null), before }
    },
  },
  {
    expectedChangedKeys: ['onboarding'],
    expectedOnboarding: {
      dismissed: [...SEED_ONBOARDING.dismissed, 'date', 'analog-clock', 'bookmarks', 'quick-dial'],
      welcomed: SEED_ONBOARDING.welcomed,
    },
    expectedType: undefined,
    name: 'open Add and record the four new Widget marks as ids only; v0.2.3 keeps the record',
    write: async () => {
      await settingsItem.setValue(SEED)
      await onboardingItem.setValue(SEED_ONBOARDING)
      const before = await fakeBrowser.storage.sync.get(null)
      await recordSeen(
        MARKS.filter((id) => ['analog-clock', 'bookmarks', 'date', 'quick-dial'].includes(id)),
      )
      return { after: await fakeBrowser.storage.sync.get(null), before }
    },
  },
  {
    expectedChangedKeys: ['layout'],
    expectedSettings: undefined,
    expectedType: 'weather',
    name: 'adding a default Weather writes its home Slot, and no size for Medium, through the page commit path',
    write: async () => {
      await settingsItem.setValue(SEED)
      await onboardingItem.setValue(SEED_ONBOARDING)
      const layout = checkLayout({ v: 2, widgets: [] })
      await layoutItem.setValue(layout)
      const added = add({ layout, readOnly: false }, 'weather', () => true)
      if (!added.ok) throw new Error(`the add was refused: ${added.reason}`)
      const weather = added.layout.widgets.find(
        (widget) => widget.kind === 'known' && widget.placed.id === added.id,
      )
      expect(weather?.kind === 'known' && weather.placed).toEqual({
        id: added.id,
        options: expect.anything(),
        slot: 'top-right',
        type: 'weather',
      })
      const before = await fakeBrowser.storage.sync.get(null)
      await commitThroughPage(added.layout, 'weather')
      return { after: await fakeBrowser.storage.sync.get(null), before }
    },
  },
  {
    expectedChangedKeys: ['layout'],
    expectedSettings: undefined,
    expectedType: 'weather',
    name: 'committing a derived 0.2.3 Weather stores its Slot',
    write: async () => {
      await fakeBrowser.storage.sync.clear()
      const settings = {
        ...SEED,
        weather: { ...DEFAULT_SETTINGS.weather, enabled: true, place: VICTORIA },
      }
      await settingsItem.setValue(settings)
      await onboardingItem.setValue(SEED_ONBOARDING)
      const before = await fakeBrowser.storage.sync.get(null)
      const derived = deriveLayout(settings)
      await commitThroughPage(derived, 'weather', settings)
      const after = await fakeBrowser.storage.sync.get(null)
      const storedWeather = (
        after.layout as { widgets: { slot: string; type: string }[] }
      ).widgets.find((widget) => widget.type === 'weather')
      expect(storedWeather).toMatchObject({ slot: 'top-right' })
      return { after, before }
    },
  },
]

describe('phase 3 synced writes', () => {
  it.each(PHASE_3_WRITES)('$name', async (row) => {
    const { expectedChangedKeys, expectedOnboarding, expectedSettings, expectedType, write } = row
    const { after: rawSync, before } = await write()

    const changedKeys = [...new Set([...Object.keys(before), ...Object.keys(rawSync)])]
      .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(rawSync[key]))
      .sort()
    expect(changedKeys).toEqual(expectedChangedKeys)
    if (expectedSettings) expect(rawSync.settings).toEqual(expectedSettings)
    else expect(rawSync.settings).toEqual(before.settings)
    expect(rawSync.onboarding).toEqual(expectedOnboarding ?? before.onboarding)
    asV030(rawSync)
    const { fellBack, settings } = await asV023(rawSync)
    expect(fellBack).toBe(false)
    expect(settings).toEqual(rawSync.settings)
    expect((await asV023(rawSync)).onboarding).toEqual(expectedOnboarding ?? before.onboarding)
    if (expectedChangedKeys.some((key) => key === 'background')) {
      expect(rawSync.background).toMatchObject({ colour: '#123456', kind: 'colour', v: 1 })
    }
    if (expectedChangedKeys.some((key) => key === 'layout')) {
      expect(rawSync.layout).toMatchObject({
        v: 2,
        widgets: expect.arrayContaining([expect.objectContaining({ type: expectedType })]),
      })
    }
  })
})

/** The Clock of the example Layout. */
function clockOf(layout: Layout) {
  const clock = layout.widgets.find(
    (widget) => widget.kind === 'known' && widget.placed.type === 'clock',
  )
  if (clock?.kind !== 'known') throw new Error('the example Layout has a Clock')
  return clock.placed
}

const changeOnboarding = (change: (record: Onboarding) => Onboarding) => async () =>
  onboardingItem.setValue(change((await onboardingItem.getValue()) ?? SEED_ONBOARDING))

type PhaseTwoWrite = {
  /**
   * What photos, font and dim hold afterwards where the write changes them; whatever it does
   * not name must still be what SEED has.
   */
  changes?: Partial<Pick<Settings, 'dim' | 'font' | 'photos'>>
  /**
   * The write starts from no synced onboarding record, so it has no `dismissed` ids to keep.
   */
  fromNoRecord?: boolean
  /**
   * The write is to `sync:layout` and nothing else: `sync:settings` and `sync:onboarding` are
   * exactly as they were, and the Layout is stored with `v: 2`.
   */
  layoutOnly?: boolean
  name: string
  /**
   * The write is to `sync:onboarding` and nothing else: `sync:settings` is exactly as it was and
   * there is no `sync:layout`, and the record has gained the one id and kept the rest.
   */
  onboardingOnly?: boolean
  /** The ids the record gains, when not `layout`: New marks, all recorded by one call, or a note's. */
  seenIds?: string[]
  /**
   * The write must leave `v: 1` at the top of the settings, which stored settings from v0.2.3
   * (the row starts from those) do not have.
   */
  stampsVersion?: boolean
  /**
   * The write is to `sync:onboarding` and nothing else, and the record is the seed's with
   * `welcomed` turned on: no id gained, none lost. `sync:settings` is exactly as it was and there
   * is no `sync:layout`.
   */
  welcomeOnly?: boolean
  /** The welcome's Sign in also ends the invite, in the same onboarding write. */
  welcomes?: boolean
  /** The write, made through the real storage items, as the page makes it. */
  write: () => Promise<void>
}

/**
 * Every write the extension can make to `sync:settings` and `sync:onboarding`, replayed through
 * the real items and read back through the frozen v0.2.3 reader. This is the standing guard
 * against resetting a device that is still on v0.2.3 (LR-15). Two things are checked for each
 * row: that v0.2.3 still reads what was written, and that the write changed only what phase 2
 * is allowed to change (see below), which the reader alone would not catch.
 *
 * What v0.2.3 does with what it reads: the settings are a loose object, so it keeps a top-level
 * key it does not know (`v`, `layout`) and writes it back on its own saves. It falls back to the
 * defaults only when a known block is missing or wrong. A key added inside `clock`, `photos` or
 * `place` is stripped, silently, the next time v0.2.3 saves.
 *
 * What phase 2 may write to `sync:settings` is only the top-level `v: 1`, `clock.hour12`, and
 * what v0.2.3 already writes (photos, dim, font, as the panel does now). It never removes a
 * block, never gives a value v0.2.3 does not know, never adds a key inside a block. Removing a
 * Clock writes only `sync:layout`; it never writes `clock.enabled`. `sync:onboarding` only gains
 * ids in `dismissed`. `sync:layout` is written only by the rows marked `layoutOnly`, which must
 * leave the settings and onboarding exactly as they were; v0.2.3 never reads or writes it (see
 * the tests below the table).
 *
 * `recordInstall('install')` writes only `local:onboarding`, which is not synced, so it is
 * correctly not a row. The "answer the welcome" row starts from a synced record, where a real
 * new install starts from `local:onboarding`; the shape is the same.
 *
 * A PR that adds a write adds a row here, in the same change.
 */
const PHASE_2_WRITES: PhaseTwoWrite[] = [
  {
    changes: { font: 'instrument-serif' },
    name: 'pull settings from the account through the guarded settings write queue',
    write: async () => {
      await pullFromAccount({ settings: { ...SEED, font: 'instrument-serif' } })
    },
  },
  {
    name: 'pull onboarding from the account through its guarded write queue',
    write: async () => {
      await pullFromAccount({
        onboarding: {
          ...SEED_ONBOARDING,
          dismissed: [...SEED_ONBOARDING.dismissed, 'account-callout'],
          v: 1,
        },
      })
      expect((await onboardingItem.getValue())?.dismissed).toContain('account-callout')
    },
  },
  {
    layoutOnly: true,
    name: 'pull a Layout from the account through the guarded Layout write queue',
    write: async () => {
      await pullFromAccount({ layout: SYNC_LAYOUT })
      expect((await fakeBrowser.storage.sync.get('layout')).layout).toEqual(SYNC_LAYOUT)
    },
  },
  {
    changes: { photos: { ...SEED.photos, frequency: '6h', mode: 'cycle' } },
    name: 'choose how often photos change',
    write: changeSettings((s) => ({
      ...s,
      photos: { ...s.photos, frequency: '6h', mode: 'cycle' },
    })),
  },
  {
    changes: { photos: { ...SEED.photos, mode: 'pinned', pinnedId: 'p2' } },
    name: 'hold the current photo with Never',
    write: changeSettings((s) => ({
      ...s,
      photos: { ...s.photos, mode: 'pinned', pinnedId: 'p2' },
    })),
  },
  {
    changes: { photos: { ...SEED.photos, mode: 'cycle' } },
    name: 'resume cycling',
    write: changeSettings((s) => ({ ...s, photos: { ...s.photos, mode: 'cycle' } })),
  },
  {
    changes: { photos: { ...SEED.photos, tags: ['city', 'coast'] } },
    name: 'filter photos by tag',
    write: changeSettings((s) => ({ ...s, photos: { ...s.photos, tags: ['city', 'coast'] } })),
  },
  ...PHOTO_CHOICES.map((photos) => ({
    name: `cycle ${photos} photos (one field of sync:background)`,
    write: async () => {
      const before = { colour: '#123456', favouritesOnly: false, future: 1, kind: 'photo', v: 1 }
      await fakeBrowser.storage.sync.set({ background: before })
      await backgroundItem.setValue({ ...(await backgroundItem.getValue()), photos })
      const { background, settings } = await fakeBrowser.storage.sync.get(null)
      expect(background).toEqual({ ...before, photos })
      expect(settings).toEqual(SEED)
      // 0.3.0 saves all it has read, so the choice is still there after a change on that device.
      expect(readBackground030(background)).toEqual(background)
    },
  })),
  {
    name: 'the first own photo joins what cycles',
    write: async () => {
      await includeOwnPhotos(backgroundItem)
      const { background, settings } = await fakeBrowser.storage.sync.get(null)
      expect(background).toEqual({ ...DEFAULT_BACKGROUND, photos: 'both' })
      expect(settings).toEqual(SEED)
    },
  },
  {
    changes: { photos: { ...SEED.photos, mode: 'pinned', pinnedId: 'own-1' } },
    name: 'keep an own photo on screen, and mark it as a favourite',
    write: async () => {
      await changeSettings((s) => ({
        ...s,
        photos: { ...s.photos, mode: 'pinned', pinnedId: 'own-1' },
      }))()
      await favouritesItem.setValue({ ids: ['own-1', 'a'], v: 1 })
    },
  },
  {
    changes: { dim: true },
    name: 'turn the dimming on',
    write: changeSettings((s) => ({ ...s, dim: true })),
  },
  {
    changes: { font: 'instrument-serif' },
    name: 'choose a font',
    write: changeSettings((s) => ({ ...s, font: 'instrument-serif' })),
  },
  {
    name: 'switch the clock to 24-hour time (clock.hour12)',
    write: changeSettings((s) => ({ ...s, clock: { ...s.clock, hour12: !s.clock.hour12 } })),
  },
  {
    changes: { font: 'instrument-serif' },
    name: 'the first save after an update from v0.2.3 adds the top-level `v: 1` (W3)',
    stampsVersion: true,
    write: async () => {
      // Settings as v0.2.3 left them: the current shape, and no `v`.
      const settings = (await fakeBrowser.storage.sync.get('settings')).settings as Settings
      await fakeBrowser.storage.sync.set({
        settings: Object.fromEntries(Object.entries(settings).filter(([key]) => key !== 'v')),
      })
      await changeSettings((s) => ({ ...s, font: 'instrument-serif' }))()
    },
  },
  {
    changes: { photos: { ...SEED.photos, pinnedId: 'p19' } },
    name: 'a burst of saves through the write queue (W2: it writes nothing new; the last value wins)',
    write: async () => {
      const writes: (string | null)[] = []
      const queue = createWriteQueue(async (value: Settings) => {
        writes.push(value.photos.pinnedId)
        await settingsItem.setValue(value)
      })
      const base = await settingsItem.getValue()
      // Twenty pins in a row, the way the page makes them, each a different photo: the first goes
      // straight out, and of the nineteen behind it only the last is written.
      await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          queue.save({ ...base, photos: { ...base.photos, pinnedId: `p${i}` } }),
        ),
      )
      expect(writes).toEqual(['p0', 'p19'])
    },
  },
  {
    layoutOnly: true,
    name: 'the first change stores the whole Layout (sync:layout)',
    write: async () => {
      await layoutItem.setValue(checkLayout(exampleLayout()))
    },
  },
  {
    layoutOnly: true,
    name: 'remove the Clock: only sync:layout is written, never clock.enabled',
    write: changeLayout((layout) => ({
      ...layout,
      widgets: layout.widgets.filter(
        (widget) => widget.kind === 'known' && widget.placed.type !== 'clock',
      ),
    })),
  },
  {
    layoutOnly: true,
    name: 'remove the Clock with × or Delete (W24, removeWidget): only sync:layout, never clock.enabled',
    write: changeLayout((layout) => {
      const clock = layout.widgets.find(
        (widget) => widget.kind === 'known' && widget.placed.type === 'clock',
      )
      if (clock?.kind !== 'known') throw new Error('the example Layout has a Clock')
      const removed = removeWidget({ layout, readOnly: false }, clock.placed.id)
      if (!removed.ok) throw new Error(`the removal was refused: ${removed.reason}`)
      return removed.layout
    }),
  },
  {
    layoutOnly: true,
    name: 'Undo that removal (W24, restoreWidget): sync:layout alone, and the Clock is back as it was',
    write: async () => {
      const layout = await storeExampleLayout()
      const clock = layout.widgets.find(
        (widget) => widget.kind === 'known' && widget.placed.type === 'clock',
      )
      if (clock?.kind !== 'known') throw new Error('the example Layout has a Clock')
      const removed = removeWidget({ layout, readOnly: false }, clock.placed.id)
      if (!removed.ok) throw new Error(`the removal was refused: ${removed.reason}`)
      await layoutItem.setValue(removed.layout)
      const restored = restoreWidget(
        { layout: removed.layout, readOnly: false },
        removed.removed,
        () => true,
      )
      if (!restored.ok) throw new Error(`the undo was refused: ${restored.reason}`)
      await layoutItem.setValue(restored.layout)
      expect(
        ((await fakeBrowser.storage.sync.get('layout')).layout as { widgets: unknown[] }).widgets,
      ).toContainEqual(clock.placed)
    },
  },
  {
    layoutOnly: true,
    name: 'delete every Widget: an empty Layout is stored, not removed',
    write: changeLayout((layout) => ({ ...layout, widgets: [] })),
  },
  {
    layoutOnly: true,
    name: 'add a Clock or a Weather from the Add menu (addWidget: sync:layout alone, never clock.enabled)',
    write: async () => {
      const first = add(
        { layout: await storeExampleLayout(), readOnly: false },
        'weather',
        () => true,
      )
      if (!first.ok) throw new Error(`the add was refused: ${first.reason}`)
      const second = add({ layout: first.layout, readOnly: false }, 'clock', () => true)
      if (!second.ok) throw new Error(`the add was refused: ${second.reason}`)
      await layoutItem.setValue(second.layout)
    },
  },
  {
    layoutOnly: true,
    name: 'add a Date Widget (addWidget and commit: sync:layout only)',
    write: async () => {
      const added = add({ layout: await storeExampleLayout(), readOnly: false }, 'date', () => true)
      if (!added.ok) throw new Error(`the add was refused: ${added.reason}`)
      await commitThroughPage(added.layout, 'date')
    },
  },
  {
    layoutOnly: true,
    name: 'the first add after an update with the Clock off: the waiting options are used and removed in one Layout write',
    write: async () => {
      // The Layout worked out from settings stored by v0.2.3 with the Clock off keeps its options.
      const derived = deriveLayout({ ...SEED, clock: { ...SEED.clock, enabled: false } })
      expect(derived.waiting).toHaveProperty('clock')
      const added = add({ layout: derived, readOnly: false }, 'clock', () => true)
      if (!added.ok) throw new Error(`the add was refused: ${added.reason}`)
      expect(added.layout.waiting).not.toHaveProperty('clock')
      await layoutItem.setValue(added.layout)
    },
  },
  {
    layoutOnly: true,
    name: 'change a Widget’s options (sync:layout; the Clock’s blocks in settings stay frozen)',
    write: changeLayout((layout) => ({
      ...layout,
      widgets: layout.widgets.map((widget) =>
        widget.kind === 'known' && widget.placed.type === 'clock'
          ? {
              ...widget,
              placed: {
                ...widget.placed,
                options: { ...widget.placed.options, showDate: true, showSeconds: true },
              },
            }
          : widget,
      ),
    })),
  },
  {
    layoutOnly: true,
    name: 'change a Weather’s options in its popover (writeOptions then setOptions: sync:layout alone)',
    write: changeLayout((layout) => {
      const weather = layout.widgets.find(
        (widget) => widget.kind === 'known' && widget.placed.type === 'weather',
      )
      if (weather?.kind !== 'known') throw new Error('the example Layout has a Weather')
      const options = writeOptions(weatherDefinition, weather.placed.options, {
        unit: 'fahrenheit',
      })
      const changed = setOptions({ layout, readOnly: false }, weather.placed.id, options)
      if (!changed.ok) throw new Error(`the change was refused: ${changed.reason}`)
      return changed.layout
    }),
  },
  {
    layoutOnly: true,
    name: 'choose Automatic for a Weather (writeOptions then setOptions: sync:layout alone)',
    write: changeLayout((layout) => {
      const weather = layout.widgets.find(
        (widget) => widget.kind === 'known' && widget.placed.type === 'weather',
      )
      if (weather?.kind !== 'known') throw new Error('the example Layout has a Weather')
      const options = writeOptions(weatherDefinition, weather.placed.options, {
        unit: 'automatic',
      })
      const changed = setOptions({ layout, readOnly: false }, weather.placed.id, options)
      if (!changed.ok) throw new Error(`the change was refused: ${changed.reason}`)
      return changed.layout
    }),
  },
  {
    layoutOnly: true,
    name: 'pick from a Widget list (OptionsForm change through writeOptions, setOptions and sync:layout)',
    write: async () => {
      await storeExampleLayout()
      const { result, unmount } = renderHook(() => useLayout(SEED))
      await waitFor(() => expect(result.current.loaded).toBe(true))
      const layout = result.current.layout
      const weather = layout.widgets.find(
        (widget) => widget.kind === 'known' && widget.placed.type === 'weather',
      )
      if (weather?.kind !== 'known') throw new Error('the example Layout has a Weather')
      const definition = {
        ...weatherDefinition,
        options: [
          ...weatherDefinition.options,
          {
            control: 'pick' as const,
            default: 'bar',
            emptyText: 'No folders',
            failedText: 'Could not load folders',
            id: 'folder',
            label: 'Folder',
            load: async () => [{ label: 'Bookmarks bar', value: 'bar' }],
          },
        ],
      }
      const options = writeOptions(
        definition as unknown as DefinitionOf<Record<string, unknown>>,
        weather.placed.options,
        { folder: 'bar' },
      )
      const changed = setOptions({ layout, readOnly: false }, weather.placed.id, options)
      if (!changed.ok) throw new Error(`the change was refused: ${changed.reason}`)
      act(() => {
        void result.current.commit(changed.layout)
      })
      await waitFor(async () => {
        const saved = await layoutItem.getValue()
        const savedWeather = saved?.widgets.find(
          (widget) => widget.kind === 'known' && widget.placed.type === 'weather',
        )
        expect(savedWeather?.kind === 'known' && savedWeather.placed.options.folder).toBe('bar')
      })
      act(() => unmount())
    },
  },
  {
    layoutOnly: true,
    name: 'change a Widget size through the page Layout commit (sync:layout alone)',
    write: sizeWidgetThroughPage,
  },
  {
    name: 'the shared 24-hour switch in a popover, after a first Layout write: clock.hour12 only',
    write: async () => {
      await storeExampleLayout()
      await changeSettings((s) => ({ ...s, clock: { ...s.clock, hour12: !s.clock.hour12 } }))()
    },
  },
  {
    name: 'answer the welcome',
    write: changeOnboarding((record) => ({ ...record, welcomed: true })),
  },
  {
    // Skip and "Show me around" both write this and nothing else: the guided tour that follows
    // (W29) is page state and stores nothing (App.tour.test.tsx runs a whole one and checks the
    // synced storage). The page's own function, on the record v0.2.3 stored.
    name: 'answer the welcome, then take the guided tour (W29; answerWelcome: welcomed gained, no id, nothing else)',
    welcomeOnly: true,
    write: changeOnboarding(answerWelcome),
  },
  {
    name: 'dismiss a callout (an id gained in `dismissed`)',
    write: changeOnboarding((record) => ({
      ...record,
      dismissed: [...record.dismissed, 'a-later-callout'],
    })),
  },
  {
    name: 'see the Add menu marks (all unseen new Widget IDs gained in one onboarding write)',
    onboardingOnly: true,
    seenIds: MARKS.filter((id) => ['analog-clock', 'bookmarks', 'date', 'quick-dial'].includes(id)),
    write: async () => {
      await recordSeen(
        MARKS.filter((id) => ['analog-clock', 'bookmarks', 'date', 'quick-dial'].includes(id)),
      )
    },
  },
  {
    name: 'dismiss the update note about the Layout (W30; dismissNews, from the record v0.2.3 stored: one id gained)',
    onboardingOnly: true,
    write: async () => {
      const note = NEWS.find(({ id }) => id === 'layout')
      if (!note) throw new Error('the news has the update note about the Layout')
      // The page's own function, on the record v0.2.3 stored (SEED_ONBOARDING has its `weather` id).
      await changeOnboarding((record) => dismissNews(record, note.id))()
    },
  },
  {
    // Its button opens Settings and stores no more than its Dismiss does.
    name: 'dismiss or act on the accounts note (both sign-in offers ended in one write)',
    onboardingOnly: true,
    seenIds: ['accounts', 'sign-in-invite'],
    write: async () => {
      const note = NEWS.find(({ id }) => id === 'accounts')
      if (!note) throw new Error('the news has the update note about accounts')
      await changeOnboarding((record) => dismissNews(record, note.id))()
    },
  },
  {
    name: 'dismiss or act on the note about Lander Plus (one id gained)',
    onboardingOnly: true,
    seenIds: ['lander-plus'],
    write: async () => {
      const note = NEWS.find(({ offered }) => offered)
      if (!note) throw new Error('the news has the note about Lander Plus')
      await changeOnboarding((record) => dismissNews(record, note.id))()
    },
  },
  {
    name: 'Sign in from the welcome (welcomed and sign-in-invite gained in one write)',
    onboardingOnly: true,
    seenIds: ['sign-in-invite'],
    welcomes: true,
    write: changeOnboarding((record) => dismissNews(answerWelcome(record), 'sign-in-invite')),
  },
  ...['Dismiss', 'Sign in'].map((answer) => ({
    name: `${answer} from the sign-in invite (one dismissed id, nothing else)`,
    onboardingOnly: true,
    seenIds: ['sign-in-invite'],
    write: changeOnboarding((record) => dismissNews(record, 'sign-in-invite')),
  })),
  {
    name: 'sign in (accounts and sign-in-invite ended together)',
    onboardingOnly: true,
    seenIds: ['accounts', 'sign-in-invite'],
    write: async () => {
      await recordSeen(['accounts', 'sign-in-invite'])
    },
  },
  {
    name: 'remember a guarded page save for the invite on this device alone',
    write: async () => {
      const before = await fakeBrowser.storage.sync.get(null)
      const stop = watchInviteChanges(() => {})
      try {
        await settingsItem.setValue(await settingsItem.getValue())
      } finally {
        stop()
      }
      expect(await signInInviteItem.getValue()).toBe(true)
      expect(await fakeBrowser.storage.sync.get(null)).toEqual(before)
    },
  },
  {
    fromNoRecord: true,
    name: 'record an update from a version that kept no record',
    write: async () => {
      await fakeBrowser.storage.sync.remove('onboarding')
      await recordInstall('update')
    },
  },
]

/** Add one row for each new synced write to the Slot Layout. */
const SLOT_LAYOUT_WRITES = [
  {
    change: (layout: Layout) => setOptions({ layout }, clockOf(layout).id, { showSeconds: true }),
    name: 'options',
  },
  { change: (layout: Layout) => setWidgetSize({ layout }, clockOf(layout).id, 'L'), name: 'size' },
  { change: (layout: Layout) => add({ layout }, 'date', () => true), name: 'add' },
  {
    change: (layout: Layout) => {
      const added = add({ layout }, 'quick-dial', () => true)
      if (!added.ok) throw new Error(added.reason)
      return setOptions({ layout: added.layout }, added.id, {
        colour: '#123456',
        icon: 'abcdefgh',
        label: 'Example',
        newTab: true,
        showIcon: true,
        url: 'https://example.com/',
      })
    },
    name: 'add a Quick dial and choose its site, icon and colour',
  },
  {
    change: (layout: Layout) => {
      const added = add({ layout }, 'calendar', () => true)
      if (!added.ok) throw new Error(added.reason)
      return setOptions({ layout: added.layout }, added.id, {
        atMost: '10',
        calendars: [
          { calendar: 'primary', connection: 'one' },
          { calendar: 'team@group.calendar.google.com', connection: 'two' },
        ],
        showJoin: false,
        showTitles: false,
      })
    },
    name: 'add a Calendar and choose its calendars, as connecting an account from it does',
  },
  { change: (layout: Layout) => removeWidget({ layout }, clockOf(layout).id), name: 'remove' },
  {
    change: (layout: Layout) =>
      moveWidget({ layout }, clockOf(layout).id, 'bottom-left', 0, () => true),
    name: 'move to another Slot',
  },
  {
    change: (layout: Layout) => {
      const removed = removeWidget({ layout }, clockOf(layout).id)
      if (!removed.ok) throw new Error(removed.reason)
      return restoreWidget({ layout: removed.layout }, removed.removed, () => true)
    },
    name: 'restore',
  },
  {
    change: (layout: Layout) => add({ layout }, 'clock', () => true),
    name: 'waiting options used',
    waiting: true,
  },
  {
    change: (layout: Layout) => setOptions({ layout }, 'converted', { showDate: true }),
    converted: true,
    name: 'first write after conversion',
  },
]

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The paths at which `after` differs from `before`, one block deep: `dim`, `photos.mode`,
 * `clock.hour12`. A key that is added or removed counts, at the top level or inside a block.
 */
const changedPaths = (before: unknown, after: unknown): string[] => {
  const was = isObject(before) ? before : {}
  const now = isObject(after) ? after : {}
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  return [...new Set([...Object.keys(was), ...Object.keys(now)])].flatMap((key) => {
    const [a, b] = [was[key], now[key]]
    if (isObject(a) && isObject(b)) {
      return [...new Set([...Object.keys(a), ...Object.keys(b)])]
        .filter((inner) => !same(a[inner], b[inner]))
        .map((inner) => `${key}.${inner}`)
    }
    return same(a, b) ? [] : [key]
  })
}

/** Everything phase 2 may change in `sync:settings`; see PHASE_2_WRITES. */
const ALLOWED_PATHS = /^dim$|^font$|^photos\.|^clock\.hour12$|^v$/

describe('what phase 2 may write, read by the frozen v0.2.3 reader', () => {
  beforeEach(async () => {
    await settingsItem.setValue(SEED)
    await onboardingItem.setValue(SEED_ONBOARDING)
  })

  it.each(PHASE_2_WRITES)(
    '$name',
    async ({
      changes,
      fromNoRecord,
      layoutOnly,
      onboardingOnly,
      seenIds,
      stampsVersion,
      welcomeOnly,
      welcomes,
      write,
    }) => {
      await write()
      const stored = await fakeBrowser.storage.sync.get(null)

      // Only what phase 2 is allowed to change has changed, and `v` is 1 where there is one.
      const disallowed = changedPaths(SEED, stored.settings).filter(
        (path) => !ALLOWED_PATHS.test(path),
      )
      expect(disallowed).toEqual([])
      if (isObject(stored.settings) && 'v' in stored.settings) expect(stored.settings.v).toBe(1)
      if (stampsVersion) expect(stored.settings).toHaveProperty('v', 1)
      // Removing a Clock, say, is a change to the Layout alone.
      if (layoutOnly) {
        expect(stored.settings).toEqual(SEED)
        expect(stored.onboarding).toEqual(SEED_ONBOARDING)
        expect(stored.layout).toHaveProperty('v', 2)
      }
      if (onboardingOnly) {
        expect(stored.settings).toEqual(SEED)
        expect(stored.layout).toBeUndefined()
        expect(stored.onboarding).toEqual({
          dismissed: [...SEED_ONBOARDING.dismissed, ...(seenIds ?? ['layout'])],
          welcomed: welcomes || SEED_ONBOARDING.welcomed,
        })
      }
      if (welcomeOnly) {
        expect(stored.settings).toEqual(SEED)
        expect(stored.layout).toBeUndefined()
        expect(stored.onboarding).toEqual({ dismissed: SEED_ONBOARDING.dismissed, welcomed: true })
      }
      // `dismissed` only gains ids.
      if (!fromNoRecord) {
        expect((stored.onboarding as Onboarding).dismissed).toEqual(
          expect.arrayContaining(SEED_ONBOARDING.dismissed),
        )
      }

      asV030(stored)

      const { fellBack, onboarding, settings } = await asV023(stored)

      expect(fellBack).toBe(false)
      // Photos, font and dim survive: the new ones where the write changed them, else the seed's.
      expect(settings).toMatchObject({
        dim: SEED.dim,
        font: SEED.font,
        photos: SEED.photos,
        ...changes,
      })
      // And v0.2.3 draws everything that was written, with nothing dropped or added.
      expect(settings).toEqual(stored.settings)
      expect(onboarding).toEqual(stored.onboarding)
      expect(readOnboarding030(stored.onboarding)).toEqual(stored.onboarding)
    },
  )

  it.each(SLOT_LAYOUT_WRITES)('Slot Layout: $name', async (row) => {
    const raw = row.converted
      ? {
          v: 1,
          widgets: [{ col: 5, h: 2, id: 'converted', options: {}, row: 4, type: 'clock', w: 4 }],
        }
      : row.waiting
        ? storedLayout(deriveLayout({ ...SEED, clock: { ...SEED.clock, enabled: false } }))
        : exampleLayout()
    await fakeBrowser.storage.sync.set({ layout: raw })
    const before = await fakeBrowser.storage.sync.get(null)
    const set = vi.spyOn(fakeBrowser.storage.sync, 'set')
    const { result, unmount } = renderHook(() => useLayout(SEED))
    await waitFor(() => expect(result.current.loaded).toBe(true))
    expect(set).not.toHaveBeenCalled()
    const changed = row.change(result.current.layout)
    if (!changed.ok) throw new Error(changed.reason)
    await act(async () => {
      await result.current.commit(changed.layout)
    })
    const stored = await fakeBrowser.storage.sync.get(null)
    expect(set.mock.calls.map(([items]) => Object.keys(items))).toEqual([['layout']])
    expect(stored.layout).toEqual(storedLayout(changed.layout))
    expect(stored.layout).toHaveProperty('v', 2)
    expect(stored.settings).toEqual(before.settings)
    expect(stored.onboarding).toEqual(before.onboarding)
    asV030(stored)
    const { fellBack, settings } = await asV023(stored)
    expect(fellBack).toBe(false)
    expect(settings).toEqual(before.settings)
    if (row.waiting) expect(changed.layout.waiting?.clock).toBeUndefined()
    act(() => unmount())
    set.mockRestore()
  })
})

describe('the options popover’s writes', () => {
  it('leave the settings as they were, apart from `v` and `clock.hour12`, and v0.2.3 reads that as the Clock’s setting', async () => {
    await settingsItem.setValue(SEED)
    await storeExampleLayout()
    const afterLayout = await fakeBrowser.storage.sync.get(null)
    expect(afterLayout.settings).toEqual(SEED)

    await changeSettings((s) => ({ ...s, clock: { ...s.clock, hour12: !s.clock.hour12 } }))()
    const stored = await fakeBrowser.storage.sync.get(null)
    asV030(stored)
    const { fellBack, settings } = await asV023(stored)

    expect(changedPaths(SEED, stored.settings)).toEqual(['clock.hour12'])
    expect(fellBack).toBe(false)
    expect(settings.clock.hour12).toBe(!SEED.clock.hour12)
    expect(settings.clock).toEqual({ ...SEED.clock, hour12: !SEED.clock.hour12 })
    // And the Layout is there, for the devices that read it.
    expect(stored.layout).toHaveProperty('v', 2)
  })
})

describe('the settings panel, now it has no Clock or Weather options (W17)', () => {
  /** A device whose Clock is off and whose Weather is set up: what v0.2.3 would show, frozen. */
  const CUSTOM: Settings = {
    ...SEED,
    clock: { enabled: false, hour12: false, showDate: true, showSeconds: true },
    weather: {
      ...DEFAULT_SETTINGS.weather,
      enabled: true,
      fields: DEFAULT_SETTINGS.weather.fields.map((field) => ({
        ...field,
        shown: field.id !== 'sun',
      })),
      followDevice: false,
      place: VICTORIA,
      unit: 'fahrenheit',
    },
  }

  it.each([
    ['Dim the photo', (s: Settings) => ({ ...s, dim: !s.dim })],
    ['Font', (s: Settings) => ({ ...s, font: 'instrument-serif' as const })],
    [
      'Change photo',
      (s: Settings) => ({
        ...s,
        photos: { ...s.photos, frequency: '6h' as const, mode: 'cycle' as const },
      }),
    ],
    ['a pinned photo', (s: Settings) => ({ ...s, photos: { ...s.photos, pinnedId: 'p2' } })],
  ])('%s leaves the Clock’s and the Weather’s blocks as they were stored', async (_, change) => {
    await settingsItem.setValue(CUSTOM)
    const background = { colour: '#123456', favouritesOnly: true, future: 1, kind: 'colour', v: 1 }
    const favourites = { future: 2, ids: ['kept-photo'], v: 1 }
    await fakeBrowser.storage.sync.set({ background, favourites })
    await changeSettings(change)()
    const stored = await fakeBrowser.storage.sync.get(null)

    asV030(stored)

    const { fellBack, settings } = await asV023(stored)

    // Not one key of `clock` or `weather` has been written: `enabled`, `showDate`, `showSeconds`
    // and the whole Weather block are exactly what was there.
    expect(JSON.stringify((stored.settings as Settings).clock)).toBe(JSON.stringify(CUSTOM.clock))
    expect(JSON.stringify((stored.settings as Settings).weather)).toBe(
      JSON.stringify(CUSTOM.weather),
    )
    expect(
      changedPaths(CUSTOM, stored.settings).filter((path) => /^clock\.|^weather\./.test(path)),
    ).toEqual([])
    expect(fellBack).toBe(false)
    expect(settings.clock).toEqual(CUSTOM.clock)
    expect(settings.weather).toEqual(CUSTOM.weather)
    expect(stored.background).toEqual(background)
    expect(stored.favourites).toEqual(favourites)
  })

  it('keeps a top-level key it does not know through a panel save, and v0.2.3 still reads it', async () => {
    // Something a later version added next to the blocks, that this one does not recognise.
    await fakeBrowser.storage.sync.set({ settings: { ...CUSTOM, future: { a: 1 } } })
    await changeSettings((s) => ({ ...s, font: 'instrument-serif' }))()
    const stored = await fakeBrowser.storage.sync.get(null)

    asV030(stored)

    const { fellBack, settings } = await asV023(stored)

    expect(stored.settings).toMatchObject({ font: 'instrument-serif', future: { a: 1 } })
    expect(fellBack).toBe(false)
    expect(settings.clock).toEqual(CUSTOM.clock)
    expect(settings.weather).toEqual(CUSTOM.weather)
    expect(settings).toMatchObject({ future: { a: 1 } })
  })
})

describe('sync:layout, which v0.2.3 never reads', () => {
  const v023Settings = { ...SETTINGS_0_2_3, v: 1 }

  it('does not change what v0.2.3 draws, however the Layout is stored', async () => {
    const without = await asV023({ settings: v023Settings })

    for (const layout of [
      exampleLayout(),
      { v: 2, whatever: ['a', 'newer', 'shape'], widgets: [] },
      'not even an object',
      { v: 1 },
    ]) {
      const withLayout = await asV023({ layout, settings: v023Settings })

      expect(withLayout.fellBack).toBe(false)
      expect(withLayout.settings).toEqual(without.settings)
      expect(withLayout.onboarding).toEqual(without.onboarding)
    }
  })

  it('is left exactly as it is by a save of v0.2.3’s own', async () => {
    const layout = JSON.parse(EXAMPLE_LAYOUT_JSON) as unknown

    const after = await saveLikeV023({ layout, settings: v023Settings }, { font: 'system' })

    expect(JSON.stringify(after.raw.layout)).toBe(EXAMPLE_LAYOUT_JSON)
    expect(after.settings).toEqual({ ...v023Settings, font: 'system' })
    expect(after.fellBack).toBe(false)
  })

  it('is left alone when v0.2.3 resets to the defaults, as it would for settings it cannot read', async () => {
    const layout = { v: 2, widgets: [] }
    const unreadable = { ...v023Settings, weather: { ...SETTINGS_0_2_3.weather, unit: 'kelvin' } }

    const after = await saveLikeV023({ layout, settings: unreadable }, { dim: false })

    expect(after.raw.layout).toEqual(layout)
  })
})

describe('background and favourites, which v0.2.3 never reads', () => {
  const background = { colour: '#123456', favouritesOnly: true, kind: 'colour', v: 1 }
  const favourites = { ids: ['pinned-for-later'], v: 1 }
  const rawSync = {
    background,
    favourites,
    settings: { ...SETTINGS_0_2_3, v: 1 },
  }
  const v023Photos = SETTINGS_0_2_3.photos as Settings['photos']

  it.each([
    ['change photo tags', { photos: { ...v023Photos, tags: ['forest'] } }],
    ['change photo frequency', { photos: { ...v023Photos, frequency: '6h' as const } }],
  ])('leaves both new items alone when v0.2.3 saves to %s', async (_, change) => {
    const after = await saveLikeV023(rawSync, change)

    expect(after.raw.background).toEqual(background)
    expect(after.raw.favourites).toEqual(favourites)
    expect(after.settings.photos).toEqual(change.photos)
  })
})

describe('a v0.3.0 device after an account pull', () => {
  it('keeps the pulled Layout and unknown settings when General saves its Font', async () => {
    const settings = { ...DEFAULT_SETTINGS, futureSetting: { kept: true } }
    await pullFromAccount({
      layout: SYNC_LAYOUT,
      onboarding: { dismissed: ['layout'], welcomed: true },
      settings,
    })
    await saveFont030('geist')
    const raw = await fakeBrowser.storage.sync.get(null)
    expect(raw.settings).toEqual({ ...settings, font: 'geist' })
    expect(raw.layout).toEqual(SYNC_LAYOUT)
    expect(raw.onboarding).toEqual({ dismissed: ['layout'], welcomed: true })
    asV030(raw)
  })
})
