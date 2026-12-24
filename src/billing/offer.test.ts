import { fakeBrowser } from 'wxt/testing/fake-browser'

import { fallbackManifest, getManifest, revalidateManifest } from '@/photos/manifest'
import { MANIFEST_CACHE_SHAPE, manifestCache } from '@/photos/storage'

import { getPaidSwitch } from './offer'

const STORES = ['chrome', 'edge', 'firefox']

const PHOTOS = fallbackManifest().photos.map((photo) => ({
  ...photo,
  sizes: [{ url: 'https://img.test/1920.webp', width: 1920 }],
}))
const served = (paid?: unknown) => ({ ...fallbackManifest(), paid, photos: PHOTOS })

/** The website answers with this manifest, and the page takes it in. */
async function serve(manifest: object) {
  vi.stubGlobal('fetch', async () => Response.json(manifest, { headers: { ETag: '"new"' } }))
  await revalidateManifest(null, Date.now())
}

/** What the switch says in each store's build. */
async function openIn() {
  const open: string[] = []
  for (const store of [...STORES, 'safari']) {
    vi.stubEnv('BROWSER', store)
    if (await getPaidSwitch()) open.push(store)
  }
  return open
}

describe('getPaidSwitch', () => {
  beforeEach(() => fakeBrowser.reset())
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it.each(STORES)('opens only the build of %s by its own key', async (store) => {
    await serve(served({ [store]: true }))
    expect(await openIn()).toEqual([store])
  })

  it('opens every build whose key is true, whatever other keys there are', async () => {
    await serve(served({ chrome: true, edge: false, firefox: true, safari: true }))
    expect(await openIn()).toEqual(['chrome', 'firefox'])
  })

  it.each([
    ['no block', undefined],
    ['an empty block', {}],
    ['every key false', { chrome: false, edge: false, firefox: false }],
    ['text for a key', { chrome: 'true', edge: 'true', firefox: 'true' }],
    ['a number for a key', { chrome: 1, edge: 1, firefox: 1 }],
    ['null for a key', { chrome: null, edge: null, firefox: null }],
    ['one key that is not a yes or no', { chrome: true, edge: true, firefox: 'yes' }],
    ['a block that is not one', true],
    ['null', null],
  ])('is closed everywhere with %s, and the photos stay', async (_name, paid) => {
    await serve(served(paid))
    expect(await openIn()).toEqual([])
    expect((await manifestCache.getValue())?.data.photos).toHaveLength(1)
  })

  it('is closed before the photo list has ever arrived, and asks for nothing', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    expect(await openIn()).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('reads the whole list again after an update, as an older version dropped the switch', async () => {
    await manifestCache.setValue({
      data: { ...fallbackManifest(), photos: PHOTOS },
      etag: '"new"',
      fetchedAt: Date.now(),
      shape: MANIFEST_CACHE_SHAPE - 1,
    })
    expect(await openIn()).toEqual([])
    // A server whose list has not changed since answers 304 to anyone who names it.
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) =>
      new Headers(init.headers).has('If-None-Match')
        ? new Response(null, { status: 304 })
        : Response.json(served({ chrome: true })),
    )
    await (
      await getManifest()
    ).revalidation
    expect(await openIn()).toEqual(['chrome'])
  })
})
