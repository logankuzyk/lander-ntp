import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'

import { unknownOwnPhotos } from '@/photos/own/client'
import { type OwnPhotos, OwnPhotosContext } from '@/photos/own/context'
import type { OwnPhoto } from '@/photos/own/storage'

import { STORY_PHOTOS } from './fixtures'

export const makeOwnPhotos = (count: number): OwnPhoto[] =>
  Array.from({ length: count }, (_, at) => ({
    bytes: 1000,
    created: '2027-01-01T00:00:00.000Z',
    focus: { x: 50, y: 50 },
    height: 1600,
    id: `own-${at}`,
    width: 2560,
  }))

/**
 * A story or test's own photos, which can be deleted. No account, storage or network is touched:
 * the pictures are those of the stories.
 */
export function OwnPhotosTestProvider({
  children,
  value,
}: {
  children: ComponentChildren
  value: Partial<OwnPhotos>
}) {
  const [photos, setPhotos] = useState(value.photos ?? null)
  const [failed, setFailed] = useState(value.failed ?? [])
  const [own] = useState<OwnPhotos>(() => ({
    ...unknownOwnPhotos,
    add: () => {},
    clearFailed: () => setFailed([]),
    endUndo: async () => {},
    openThumbnail: async (id) => {
      const picture = STORY_PHOTOS[Number(id.replace('own-', '')) % STORY_PHOTOS.length]
      return { release: () => {}, url: picture?.sizes[0]?.url ?? '' }
    },
    refresh: async () => true,
    remove: async (id) => setPhotos((all) => all && all.filter((photo) => photo.id !== id)),
    undoDelete: async () => {},
    watch: () => () => {},
    ...value,
  }))
  return (
    <OwnPhotosContext.Provider value={{ ...own, failed, photos }}>
      {children}
    </OwnPhotosContext.Provider>
  )
}
