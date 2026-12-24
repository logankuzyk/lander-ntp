import type { PhotoChoice } from '@/backdrop/photoChoice'

import type { Photo } from './schema'
import { poolIds } from './tags'

export type PhotoPool = {
  favouritesGone: boolean
  ids: string[]
  source: 'all' | 'favourites' | 'own' | 'tags'
  /** What to show while the file of no photo in the pool is here: always Lander's photos. */
  standIn: string[]
}

/** Pick the photos a new draw may use, keeping the tag rules as the fallback. */
export function poolFor({
  choice = 'lander',
  favourites,
  favouritesOnly,
  own = [],
  photos,
  tags,
}: {
  /** Which photos cycle. It acts as Lander's while there are no own photos. */
  choice?: PhotoChoice
  favourites: readonly string[]
  favouritesOnly: boolean
  /** The ids of the own photos. */
  own?: readonly string[]
  photos: readonly Photo[]
  tags: readonly string[]
}): PhotoPool {
  const isFallback = photos.length === 1 && photos[0]?.id === 'fallback'
  const lander = poolIds(photos, tags)
  if (favouritesOnly) {
    const favouriteIds = new Set(favourites)
    const all = [...(isFallback ? [] : photos.map(({ id }) => id)), ...own]
    const ids = all.filter((id) => favouriteIds.has(id))
    if (ids.length > 0) return { favouritesGone: false, ids, source: 'favourites', standIn: lander }
  }

  const favouritesGone = favouritesOnly && !isFallback
  const cycled = own.length > 0 ? choice : 'lander'
  if (cycled === 'own') return { favouritesGone, ids: [...own], source: 'own', standIn: lander }
  const tagged = new Set(tags)
  const hasTagMatch = photos.some((photo) => photo.tags.some(({ slug }) => tagged.has(slug)))
  return {
    favouritesGone,
    // The bundled photo is none of Lander's list: it only stands in.
    ids: cycled === 'both' ? [...(isFallback ? [] : lander), ...own] : lander,
    source: hasTagMatch ? 'tags' : 'all',
    standIn: lander,
  }
}
