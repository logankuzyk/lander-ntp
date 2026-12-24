import { createContext } from 'preact'

import type { OwnPhotosClient, OwnPhotosState } from './client'

/** What came of asking for a photo's file. `gone` is of this photo alone, `offline` of any. */
export type BroughtPhoto = 'gone' | 'here' | 'offline'

/** A picture at an address that works until it is released. */
export type OpenedPhoto = { release: () => void; url: string }

export type OwnPhotos = OwnPhotosState &
  Pick<
    OwnPhotosClient,
    | 'add'
    | 'bringPhoto'
    | 'clearFailed'
    | 'dropPhoto'
    | 'endUndo'
    | 'keepPhotos'
    | 'refresh'
    | 'refreshIfOld'
    | 'remove'
    | 'setFocus'
    | 'storedPhotos'
    | 'undoDelete'
    | 'watch'
  > & {
    /** The whole photo, from this browser alone: `bringPhoto` first gets it here. */
    openPhoto: (id: string) => Promise<OpenedPhoto | null>
    openThumbnail: (id: string) => Promise<OpenedPhoto | null>
  }

/** Only fixtures provide a value. The product hook owns its live client. */
export const OwnPhotosContext = createContext<OwnPhotos | null>(null)
