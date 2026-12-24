import { act, renderHook, waitFor } from '@testing-library/preact'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { account } from '@/account/account'
import { favouritesItem } from '@/backdrop/favourites'
import type { PhotoChoice } from '@/backdrop/photoChoice'
import { backgroundItem, DEFAULT_BACKGROUND } from '@/backdrop/storage'
import { NO_ENTITLEMENT } from '@/billing/shared/entitlement'
import { fakeAccountServer, type ServerRequest } from '@/test/accountServer'
import { fakeCaches } from '@/test/fakeCaches'
import { makeManifest, makePhoto } from '@/test/fixtures'

import { createPhotoCache } from './own/cache'
import type { PhotoSettings, PhotoState } from './rotation'
import { MANIFEST_CACHE_SHAPE, manifestCache, photoState } from './storage'
import { usePhotoRotation } from './usePhotoRotation'

const EMAIL = 'person@example.com'
const LANDER = ['a', 'b', 'c']
const OWN = ['own-1', 'own-2', 'own-3']
const paid = { ...NO_ENTITLEMENT, plan: 'monthly' as const, state: 'active' as const }
const ended = { ...paid, endedAt: '2026-01-03T12:00:00.000Z', state: 'ended' as const }

let server: ReturnType<typeof fakeAccountServer>
let caches: ReturnType<typeof fakeCaches>
let isOnline: boolean
/** The addresses of own photos that are in use. */
let urls: Set<string>

const isWhole = ({ method, path }: ServerRequest) =>
  method === 'GET' && /^\/v1\/photos\/[^/]+$/.test(path)
const lists = () =>
  server.requests.filter(({ method, path }) => method === 'GET' && path === '/v1/photos').length
const isOwn = (id: string | undefined) => id?.startsWith('own-') === true

const cycle = (over: Partial<PhotoSettings> = {}): PhotoSettings => ({
  frequency: 'every-visit',
  mode: 'cycle',
  pinnedId: null,
  tags: [],
  ...over,
})
const choose = (photos: PhotoChoice, more = {}) =>
  backgroundItem.setValue({ ...DEFAULT_BACKGROUND, photos, ...more })
const showing = (currentId: string, bag: string[] = [], more: Partial<PhotoState> = {}) =>
  photoState.setValue({ bag, currentId, shownAt: Date.now(), ...more })
const signIn = () => fakeBrowser.storage.local.set({ account: { email: EMAIL, token: 'token' } })

/** This browser knows these own photos, and has the files of some. */
const has = async (files: string[] = [], ids = OWN) => {
  server.photos.splice(0)
  for (const id of ids) server.addPhoto(id)
  await fakeBrowser.storage.local.set({
    ownPhotos: {
      email: EMAIL,
      etag: null,
      photos: structuredClone(server.photos),
      readAt: Date.now(),
      removing: [],
      rev: 0,
      shown: files,
    },
  })
  const cache = createPhotoCache('own-photos')
  for (const id of files) await cache.keep(id, new Blob([id]))
}

/** A new tab. Everything it does by itself has been done once this resolves. */
const visit = async (settings = cycle()) => {
  const seen: (string | null)[] = []
  const view = renderHook(
    (current: PhotoSettings) => {
      const rotation = usePhotoRotation(current)
      const { photo } = rotation
      const id = photo?.id ?? null
      if (seen.at(-1) !== id) seen.push(id)
      return rotation
    },
    { initialProps: settings },
  )
  await waitFor(() => expect(view.result.current.photo).not.toBeNull())
  await quiet()
  return { ...view, id: () => view.result.current.photo?.id, seen }
}
const quiet = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)))

beforeEach(async () => {
  isOnline = true
  urls = new Set()
  let made = 0
  server = fakeAccountServer()
  server.setBilling({ entitlement: paid, preview: false })
  caches = fakeCaches()
  vi.stubGlobal('caches', caches)
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (isOnline && new URL(input).pathname.startsWith('/v1/')) return server.fetch(input, init)
    throw new TypeError('No network')
  })
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:${(made += 1)}`
    urls.add(url)
    return url
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => void urls.delete(url))
  await signIn()
  await fakeBrowser.storage.local.set({
    entitlement: { email: EMAIL, entitlement: paid, preview: false },
  })
  await manifestCache.setValue({
    data: makeManifest(LANDER.map((id) => makePhoto(id))),
    etag: null,
    fetchedAt: Date.now(),
    shape: MANIFEST_CACHE_SHAPE,
  })
  await showing('a', ['b', 'c'])
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('what a new tab shows', () => {
  it.each<[string, PhotoChoice | undefined, boolean, boolean, 'lander' | 'own']>([
    ['no choice', undefined, true, true, 'lander'],
    ['Lander’s', 'lander', true, true, 'lander'],
    ['own ones', 'own', true, true, 'own'],
    ['own ones, signed out', 'own', false, true, 'lander'],
    ['both, signed out', 'both', false, true, 'lander'],
    ['own ones, with none', 'own', true, false, 'lander'],
    ['both, with none', 'both', true, false, 'lander'],
  ])('%s', async (_name, choice, isSignedIn, hasSome, kind) => {
    if (choice) await choose(choice)
    await has(hasSome ? OWN : [], hasSome ? OWN : [])
    if (!isSignedIn) await fakeBrowser.storage.local.remove('account')
    const { id, seen } = await visit()
    expect(isOwn(id())).toBe(kind === 'own')
    // It was the first to show, and nothing before it.
    expect(seen).toEqual([null, id()])
  })

  it('waits for what this browser knows of the account, which may be the last to come', async () => {
    await choose('own')
    await has(OWN)
    const session = account.session.bind(account)
    let asked = 0
    vi.spyOn(account, 'session').mockImplementation(async () => {
      // Those that look at it as the tab opens.
      if ((asked += 1) <= 2) await new Promise((resolve) => setTimeout(resolve, 40))
      return session()
    })
    const { seen } = await visit()
    expect(seen).toEqual([null, expect.stringMatching(/^own-/)])
  })

  it('is any of both, each once in a round', async () => {
    await choose('both')
    await has(OWN)
    await fakeBrowser.storage.local.remove('photoState')
    const shown: (string | undefined)[] = []
    for (let tab = 0; tab < 6; tab += 1) {
      const { id, unmount } = await visit()
      shown.push(id())
      act(unmount)
    }
    expect([...shown].sort()).toEqual([...LANDER, ...OWN])
  })

  it('is a favourite of either set with Favourites only, whatever the choice', async () => {
    await choose('lander', { favouritesOnly: true })
    await favouritesItem.setValue({ ids: ['own-2'], v: 1 })
    await has(OWN)
    expect((await visit()).id()).toBe('own-2')
  })

  it('has the file’s address, its point to keep in view and no details', async () => {
    await choose('own')
    await has(['own-1'], ['own-1'])
    const { result } = await visit()
    expect(result.current.photo).toMatchObject({
      exif: {},
      focalX: 50,
      own: true,
      pageUrl: null,
      sizes: [{ url: [...urls][0] }],
    })
    await act(async () => {
      const item = await fakeBrowser.storage.local.get('ownPhotos')
      const kept = structuredClone(item.ownPhotos) as { photos: { focus: object }[] }
      kept.photos[0]!.focus = { x: 5, y: 95 }
      await fakeBrowser.storage.local.set({ ownPhotos: kept })
    })
    await waitFor(() =>
      expect(result.current.photo).toMatchObject({
        focalX: 5,
        focalY: 95,
        sizes: [{ url: [...urls][0] }],
      }),
    )
  })
})

describe('an own photo whose file is not here', () => {
  it('is never waited for: Lander’s show until one has come', async () => {
    await choose('own')
    await has([])
    let answer = () => {}
    server.answer = (request) =>
      isWhole(request) ? new Promise((resolve) => (answer = () => resolve(undefined))) : undefined
    const { id, result, seen } = await visit()
    expect(LANDER).toContain(id())
    server.answer = undefined
    await act(async () => answer())
    await waitFor(() => expect(isOwn(id())).toBe(true))
    expect(seen).toHaveLength(3)
    expect(result.current.photo?.own).toBe(true)
  })

  it('is fetched while another shows, so that the next tab has it', async () => {
    await choose('both')
    await has([])
    await showing('a', ['b', 'own-1', 'c'], { dealt: { mixed: true, own: OWN } })
    const one = await visit()
    expect(one.id()).toBe('b')
    expect(caches.ids('own-photos')).toEqual(['own-1'])
    act(one.unmount)
    const two = await visit()
    expect(two.seen).toEqual([null, 'own-1'])
    // The one after it is Lander's, so nothing more was asked for.
    expect(server.requests.filter(isWhole)).toHaveLength(1)
  })

  it('is passed over when it is gone, or cannot be drawn', async () => {
    await choose('own')
    await has([])
    server.answer = (request) =>
      isWhole(request) && request.path.endsWith('own-1')
        ? Response.json({ error: 'not_found' }, { status: 404 })
        : undefined
    await showing('a', OWN, { dealt: { mixed: false, own: OWN } })
    const { id, result } = await visit()
    await waitFor(() => expect(id()).toBe('own-2'))
    act(() => result.current.onUnreadable(result.current.photo!))
    await quiet()
    expect(id()).toBe('own-3')
    expect(caches.ids('own-photos')).not.toContain('own-2')
    act(() => result.current.onUnreadable(result.current.photo!))
    await quiet()
    // None is left to try, and no request is repeated.
    expect(LANDER).toContain(id())
    expect(server.requests.filter(isWhole).length).toBeLessThanOrEqual(3)
  })

  it('leaves Lander’s photos to themselves when one of those cannot be drawn', async () => {
    const { id, result } = await visit()
    const before = id()
    act(() => result.current.onUnreadable(result.current.photo!))
    await quiet()
    expect(id()).toBe(before)
  })

  it('is waited for by the next-photo button when there is nothing else', async () => {
    await choose('own')
    await has([])
    let answer = () => {}
    server.answer = (request) =>
      isWhole(request) ? new Promise((resolve) => (answer = () => resolve(undefined))) : undefined
    const { id, result } = await visit(cycle({ frequency: 'daily' }))
    let moved: Promise<unknown> | undefined
    act(() => void (moved = result.current.next()))
    await quiet()
    expect(result.current.waiting).toBe(true)
    await act(async () => {
      answer()
      await moved
    })
    expect(isOwn(id())).toBe(true)
    expect(result.current.waiting).toBe(false)
  })

  it('is waited for once it is asked for by hand', async () => {
    await has([])
    const { id, result } = await visit()
    let answer = () => {}
    server.answer = (request) =>
      isWhole(request) ? new Promise((resolve) => (answer = () => resolve(undefined))) : undefined
    let selected: Promise<boolean> | undefined
    act(() => void (selected = result.current.select('own-3')))
    await quiet()
    expect(result.current.waiting).toBe(true)
    expect(isOwn(id())).toBe(false)
    await act(async () => {
      answer()
      expect(await selected).toBe(true)
    })
    expect(id()).toBe('own-3')
    expect(result.current.waiting).toBe(false)
  })

  it.each(['another photo', 'the next one'])(
    'does not come over %s that was asked for after it',
    async (what) => {
      await has([])
      const { id, result } = await visit()
      let answer = () => {}
      server.answer = (request) =>
        isWhole(request) ? new Promise((resolve) => (answer = () => resolve(undefined))) : undefined
      let first: Promise<boolean> | undefined
      act(() => void (first = result.current.select('own-3')))
      await quiet()
      await act(async () => {
        if (what === 'another photo') expect(await result.current.select('c')).toBe(true)
        else await result.current.next()
      })
      const later = id()
      expect(LANDER).toContain(later)
      expect(result.current.waiting).toBe(false)
      await act(async () => {
        answer()
        expect(await first).toBe(false)
      })
      await quiet()
      expect(id()).toBe(later)
    },
  )

  it('says when it cannot be had, and leaves what shows', async () => {
    await has([])
    const { id, result } = await visit()
    const before = id()
    isOnline = false
    await act(async () => expect(await result.current.select('own-3')).toBe(false))
    expect(id()).toBe(before)
    expect(result.current.waiting).toBe(false)
  })
})

describe('offline', () => {
  beforeEach(() => {
    isOnline = false
  })

  it('draws from the photos that are here', async () => {
    await choose('own')
    await has(['own-1', 'own-3'])
    const { id, result } = await visit(cycle({ frequency: 'daily' }))
    const shown = new Set<string | undefined>()
    for (let press = 0; press < 6; press += 1) {
      await act(async () => void (await result.current.next()))
      shown.add(id())
    }
    expect([...shown].sort()).toEqual(['own-1', 'own-3'])
  })

  it('falls back to Lander’s with none here, and goes on when the network is back', async () => {
    await choose('own')
    await has([])
    const { id, result } = await visit()
    expect(LANDER).toContain(id())
    await act(async () => void (await result.current.next()))
    await quiet()
    expect(LANDER).toContain(id())
    isOnline = true
    act(() => void window.dispatchEvent(new Event('online')))
    await waitFor(() => expect(isOwn(id())).toBe(true))
  })

  it('asks for the list once the network is back, when this browser has never had it', async () => {
    await choose('own')
    await fakeBrowser.storage.local.remove('ownPhotos')
    for (const one of ['own-1', 'own-2']) server.addPhoto(one)
    const { id } = await visit()
    expect(LANDER).toContain(id())
    isOnline = true
    act(() => void window.dispatchEvent(new Event('online')))
    await waitFor(() => expect(isOwn(id())).toBe(true))
  })
})

describe('the photo that is held', () => {
  const held = cycle({ mode: 'pinned', pinnedId: 'own-2' })

  it('shows on a device that has it', async () => {
    await has(['own-2'])
    expect((await visit(held)).seen).toEqual([null, 'own-2'])
  })

  it('is skipped where nobody is signed in, and nothing is written over', async () => {
    await fakeBrowser.storage.local.remove('account')
    await favouritesItem.setValue({ ids: ['own-2'], v: 1 })
    const before = await fakeBrowser.storage.sync.get(null)
    expect(LANDER).toContain((await visit(held)).id())
    expect(await fakeBrowser.storage.sync.get(null)).toEqual(before)
    expect(server.requests).toEqual([])
  })

  it('is got from the server by a device that has never had it', async () => {
    for (const id of OWN) server.addPhoto(id)
    const { id, seen } = await visit(held)
    await waitFor(() => expect(id()).toBe('own-2'))
    expect(LANDER).toContain(seen[1])
    // And stays: the cycled photos before it do not push it out.
    expect(caches.ids('own-photos')).toEqual(['own-2'])
  })
})

describe('signing out', () => {
  it('takes the photo away before anything else shows, and its address', async () => {
    await choose('own')
    await has(OWN)
    const { id, seen } = await visit()
    expect(urls.size).toBe(1)
    seen.length = 0
    await act(async () => void (await account.signOut()))
    expect(LANDER).toContain(id())
    // Nothing in between, so the page starts over with Lander's and does not fade from the other.
    expect(seen[0]).toBeNull()
    expect(seen).toHaveLength(2)
    expect(urls.size).toBe(0)
    expect(await caches.has('own-photos')).toBe(false)
    expect((await backgroundItem.getValue()).photos).toBe('own')
  })

  it('keeps one out that was on its way', async () => {
    await choose('own')
    await has([])
    let answer = () => {}
    server.answer = (request) =>
      isWhole(request) ? new Promise((resolve) => (answer = () => resolve(undefined))) : undefined
    const { id } = await visit()
    await act(async () => void (await account.signOut()))
    await act(async () => answer())
    await quiet()
    expect(LANDER).toContain(id())
    expect(urls.size).toBe(0)
    expect(caches.ids('own-photos')).toEqual([])
  })

  it('has it all work again after signing in', async () => {
    await choose('own')
    await has(OWN)
    const { id } = await visit()
    await act(async () => void (await account.signOut()))
    expect(isOwn(id())).toBe(false)
    await act(signIn)
    await waitFor(() => expect(isOwn(id())).toBe(true))
  })
})

describe('the photos change', () => {
  it('moves on from one that is deleted, and back to it when it is held', async () => {
    await choose('own')
    await has(OWN)
    const { id, rerender, seen } = await visit(cycle({ frequency: 'daily' }))
    const first = id()!
    const setRemoving = (removing: object[]) =>
      act(async () => {
        const { ownPhotos } = await fakeBrowser.storage.local.get('ownPhotos')
        await fakeBrowser.storage.local.set({ ownPhotos: { ...(ownPhotos as object), removing } })
      })
    seen.length = 0
    await setRemoving([{ at: Date.now(), id: first }])
    await waitFor(() => expect(id()).not.toBe(first))
    expect(isOwn(id())).toBe(true)
    // The page was not blank between them.
    expect(seen).not.toContain(null)
    rerender(cycle({ mode: 'pinned', pinnedId: first }))
    await quiet()
    expect(id()).not.toBe(first)
    await setRemoving([])
    await waitFor(() => expect(id()).toBe(first))
  })

  it('moves to an own photo as they are chosen, and from it when Lander’s are', async () => {
    await has(OWN)
    const { id } = await visit()
    expect(isOwn(id())).toBe(false)
    await act(() => choose('own'))
    await waitFor(() => expect(isOwn(id())).toBe(true))
    await act(() => choose('both'))
    await quiet()
    expect(isOwn(id())).toBe(true)
    await act(() => choose('lander'))
    await waitFor(() => expect(isOwn(id())).toBe(false))
  })

  it('does not show one that was deleted while it opened', async () => {
    await has(['own-1'], ['own-1'])
    const { id, result } = await visit(cycle({ frequency: 'daily' }))
    let answer = () => {}
    const open = caches.open.bind(caches)
    vi.stubGlobal('caches', {
      ...caches,
      open: async (name: string) => {
        if (name === 'own-photos') await new Promise<void>((resolve) => (answer = resolve))
        return open(name)
      },
    })
    let selected: Promise<boolean> | undefined
    act(() => void (selected = result.current.select('own-1')))
    await act(async () => {
      const { ownPhotos } = await fakeBrowser.storage.local.get('ownPhotos')
      await fakeBrowser.storage.local.set({
        ownPhotos: { ...(ownPhotos as object), removing: [{ at: Date.now(), id: 'own-1' }] },
      })
    })
    await quiet()
    await act(async () => {
      answer()
      vi.stubGlobal('caches', caches)
      await selected
    })
    await quiet()
    expect(LANDER).toContain(id())
  })

  it('has two tabs show the same one', async () => {
    await choose('own')
    await has(OWN)
    const settings = cycle({ frequency: 'daily' })
    const one = await visit(settings)
    const two = await visit(settings)
    expect(two.id()).toBe(one.id())
    await act(async () => void (await two.result.current.next()))
    await waitFor(() => expect(one.id()).toBe(two.id()))
    expect(isOwn(one.id())).toBe(true)
  })

  it('gives back the addresses the page has moved on from', async () => {
    await choose('own')
    await has(OWN)
    const { result, unmount } = await visit(cycle({ frequency: 'daily' }))
    await act(async () => void (await result.current.next()))
    expect(urls.size).toBe(2)
    act(() => result.current.onSettled())
    expect([...urls]).toEqual([result.current.photo?.sizes[0]?.url])
    act(unmount)
    expect(urls.size).toBe(0)
  })
})

describe('the requests of a new tab', () => {
  const setPlan = (entitlement: typeof NO_ENTITLEMENT | typeof paid) =>
    fakeBrowser.storage.local.set({ entitlement: { email: EMAIL, entitlement, preview: false } })

  it.each<[string, () => Promise<unknown>]>([
    ['a free account', () => setPlan(NO_ENTITLEMENT)],
    ['a paid account that never had one', async () => {}],
    [
      'a free account whose page says both',
      async () => {
        await setPlan(NO_ENTITLEMENT)
        await choose('both')
      },
    ],
    [
      'an account whose plan ended, and has none left',
      async () => {
        await setPlan(ended)
        await choose('both')
        await has([], [])
        const { ownPhotos } = await fakeBrowser.storage.local.get('ownPhotos')
        await fakeBrowser.storage.local.set({ ownPhotos: { ...(ownPhotos as object), readAt: 1 } })
      },
    ],
    [
      'nobody signed in',
      async () => {
        await choose('own')
        await fakeBrowser.storage.local.remove('account')
      },
    ],
  ])('are none for %s', async (_name, prepare) => {
    await prepare()
    await visit()
    expect(server.requests).toEqual([])
  })

  it.each([paid, ended])('read the list once in six hours for who may have some', async (plan) => {
    await setPlan(plan)
    await choose('both')
    const one = await visit()
    expect(lists()).toBe(1)
    act(one.unmount)
    const two = await visit()
    expect(lists()).toBe(1)
    act(two.unmount)
    for (const id of OWN) server.addPhoto(id)
    await has([])
    const { ownPhotos } = await fakeBrowser.storage.local.get('ownPhotos')
    await fakeBrowser.storage.local.set({
      ownPhotos: { ...(ownPhotos as object), readAt: Date.now() - 6 * 60 * 60_000 },
    })
    await visit()
    expect(lists()).toBe(2)
  })
})
