import { createContext } from 'preact'

import type { OwnPhotosClient, OwnPhotosState } from './client'

/** A picture at an address that works until it is released. */
export type OpenedPhoto = { release: () => void; url: string }

export type OwnPhotos = OwnPhotosState &
  Pick<
    OwnPhotosClient,
    'add' | 'clearFailed' | 'endUndo' | 'refresh' | 'remove' | 'undoDelete' | 'watch'
  > & { openThumbnail: (id: string) => Promise<OpenedPhoto | null> }

/** Only fixtures provide a value. The product hook owns its live client. */
export const OwnPhotosContext = createContext<OwnPhotos | null>(null)
