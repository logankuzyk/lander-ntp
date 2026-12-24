import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { layoutItem } from '@/layout/storage'
import { DEFAULT_SETTINGS } from '@/settings/schema'

import { syncClient } from './client'
import { SYNC_LAYOUT } from './shapes/fixtures'

const json = (value: unknown) =>
  new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })

beforeEach(async () => {
  syncClient.reset()
  await fakeBrowser.storage.local.set({ account: { email: 'person@example.com', token: 'token' } })
  vi.spyOn(fakeBrowser.permissions, 'contains').mockResolvedValue(true as never)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it.each([
  SYNC_LAYOUT,
  {
    future: true,
    v: 1,
    widgets: [{ col: 5, h: 2, id: 'clock', options: {}, row: 4, type: 'clock', w: 4 }],
  },
])('downloads Layout v$v unchanged and lets the page read it', async (layout) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input, init) =>
      init?.method === 'PUT'
        ? json({ changed: true, rev: 2 })
        : json({ items: { layout: { v: layout.v, value: layout } }, rev: 1 }),
    ),
  )

  await syncClient.initialize()

  expect((await fakeBrowser.storage.sync.get('layout')).layout).toEqual(layout)
  expect(await layoutItem.read()).toMatchObject({ newer: false })
  expect(syncClient.status.ready).toBe(true)
})

it('downloads onboarding without a version and keeps unknown keys from both devices', async () => {
  await fakeBrowser.storage.sync.set({
    onboarding: { dismissed: ['browser'], futureBrowser: true, welcomed: false },
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input, init) =>
      init?.method === 'PUT'
        ? json({ changed: true, rev: 2 })
        : json({
            items: {
              onboarding: {
                v: 1,
                value: {
                  dismissed: ['account'],
                  futureAccount: true,
                  v: 1,
                  welcomed: true,
                },
              },
            },
            rev: 1,
          }),
    ),
  )

  await syncClient.initialize()

  expect((await fakeBrowser.storage.sync.get('onboarding')).onboarding).toEqual({
    dismissed: ['account', 'browser'],
    futureAccount: true,
    futureBrowser: true,
    welcomed: true,
  })
})

describe('versions on first sign-in', () => {
  const newerItems = [
    ['settings', { ...DEFAULT_SETTINGS, v: 2 }],
    ['layout', { v: 3, widgets: [] }],
    ['onboarding', { dismissed: ['future'], v: 2, welcomed: true }],
  ] as const

  it.each(newerItems)(
    'leaves newer local %s untouched without uploading defaults',
    async (key, value) => {
      await fakeBrowser.storage.sync.set({ [key]: value })
      const before = await fakeBrowser.storage.sync.get(null)
      const fetch = vi.fn(async () => json({ items: {}, rev: 0 }))
      vi.stubGlobal('fetch', fetch)

      await syncClient.initialize()

      expect(await fakeBrowser.storage.sync.get(null)).toEqual(before)
      expect(fetch.mock.calls).toHaveLength(1)
      expect(syncClient.status.ready).toBe(false)
    },
  )

  it.each(newerItems)(
    'leaves newer remote %s untouched without restamping or uploading it',
    async (key, value) => {
      const fetch = vi.fn(async () => json({ items: { [key]: { v: value.v, value } }, rev: 1 }))
      vi.stubGlobal('fetch', fetch)

      await syncClient.initialize()

      expect(await fakeBrowser.storage.sync.get(null)).toEqual({})
      expect(fetch.mock.calls).toHaveLength(1)
      expect(syncClient.status.ready).toBe(false)
    },
  )

  it.each(['account', 'browser'] as const)(
    'protects a newer Layout that arrived while the %s choice was open',
    async (choice) => {
      await fakeBrowser.storage.local.set({
        'sync-choice': {
          email: 'person@example.com',
          local: { settings: DEFAULT_SETTINGS },
          remote: { layout: SYNC_LAYOUT, settings: DEFAULT_SETTINGS },
          rev: 1,
          state: 'needs-choice',
          v: 1,
        },
      })
      const newer = { future: true, v: 3, widgets: [] }
      await fakeBrowser.storage.sync.set({ layout: newer })
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => json({ changed: true, rev: 2 })),
      )

      await syncClient.choose(choice)

      expect((await fakeBrowser.storage.sync.get('layout')).layout).toEqual(newer)
      expect(syncClient.status.ready).toBe(false)
    },
  )
})
