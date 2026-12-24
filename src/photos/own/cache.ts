/** A cache takes web addresses only. Nothing is ever asked of this one. */
const addressOf = (id: string) => `https://own-photos.invalid/${encodeURIComponent(id)}`

const caches = () => globalThis.caches as CacheStorage | undefined

/**
 * Files of own photos in this browser's Cache Storage, by the photo's id. The browser may have no
 * such storage, as in a private window, or no room: then nothing is kept, and nothing fails.
 */
export function createPhotoCache(name: string) {
  /** Undefined when there is no such cache: only `keep` makes one. */
  const opened = async () => ((await caches()?.has(name)) ? caches()?.open(name) : undefined)
  const orNothing = async <T>(work: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await work()
    } catch {
      return undefined
    }
  }
  return {
    clear: () => orNothing(async () => void (await caches()?.delete(name))),
    get: (id: string): Promise<Blob | undefined> =>
      orNothing(async () => (await (await opened())?.match(addressOf(id)))?.blob()),
    /** The ids of the photos with a file here. */
    ids: async (): Promise<string[]> =>
      (await orNothing(async () =>
        ((await (await opened())?.keys()) ?? []).map(({ url }) =>
          decodeURIComponent(new URL(url).pathname.slice(1)),
        ),
      )) ?? [],
    keep: (id: string, file: Blob) =>
      orNothing(async () => {
        await (await caches()?.open(name))?.put(addressOf(id), new Response(file))
      }),
    /** Drops the files of every other photo. */
    keepOnly: (ids: readonly string[]) =>
      orNothing(async () => {
        const cache = await opened()
        const kept = new Set(ids.map(addressOf))
        for (const request of (await cache?.keys()) ?? []) {
          if (!kept.has(request.url)) await cache?.delete(request)
        }
      }),
    remove: (id: string) =>
      orNothing(async () => void (await (await opened())?.delete(addressOf(id)))),
  }
}

export type PhotoCache = ReturnType<typeof createPhotoCache>

export const thumbnailCache = createPhotoCache('own-photo-thumbnails')

/** Whole photos, for the page: `OwnPhotosClient.keepPhotos` says which. */
export const wholePhotoCache = createPhotoCache('own-photos')

/** Every cache with files of own photos: all of them go at a sign-out. A new one is named here. */
const photoCaches: readonly PhotoCache[] = [thumbnailCache, wholePhotoCache]

export async function clearPhotoCaches(): Promise<void> {
  await Promise.all(photoCaches.map((cache) => cache.clear()))
}
