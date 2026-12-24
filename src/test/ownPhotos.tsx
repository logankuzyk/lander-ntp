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

const openStoryPhoto: OwnPhotos['openPhoto'] = async (id) => {
  const picture = STORY_PHOTOS[Number(id.replace('own-', '')) % STORY_PHOTOS.length]
  return { release: () => {}, url: picture?.sizes[0]?.url ?? '' }
}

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
    bringPhoto: async () => 'here',
    clearFailed: () => setFailed([]),
    dropPhoto: async () => {},
    endUndo: async () => {},
    keepPhotos: async () => (value.photos ?? []).map(({ id }) => id),
    openPhoto: openStoryPhoto,
    openThumbnail: openStoryPhoto,
    refresh: async () => true,
    refreshIfOld: async () => {},
    remove: async (id) => setPhotos((all) => all && all.filter((photo) => photo.id !== id)),
    setFocus: async (id, focus) => {
      setPhotos((all) => all && all.map((photo) => (photo.id === id ? { ...photo, focus } : photo)))
      return true
    },
    signedIn: true,
    storedPhotos: async () => (value.photos ?? []).map(({ id }) => id),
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
