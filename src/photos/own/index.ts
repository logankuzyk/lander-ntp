import { useContext, useEffect, useState } from 'preact/hooks'

import { account } from '@/account/account'
import { includeOwnPhotos } from '@/backdrop/photoChoice'
import { backgroundItem } from '@/backdrop/storage'

import { OwnPhotosClient, unknownOwnPhotos } from './client'
import { type OpenedPhoto, type OwnPhotos, OwnPhotosContext } from './context'

export type { UploadError } from './client'
export type { OwnPhotos } from './context'

const client = new OwnPhotosClient({
  account,
  onFirstPhoto: () => includeOwnPhotos(backgroundItem),
})
let users = 0
let stop: (() => void) | undefined

const opened = (file: Blob | null): OpenedPhoto | null => {
  if (!file) return null
  const url = URL.createObjectURL(file)
  return { release: () => URL.revokeObjectURL(url), url }
}
const openPhoto: OwnPhotos['openPhoto'] = async (id) => opened(await client.photo(id))
const openThumbnail: OwnPhotos['openThumbnail'] = async (id) => opened(await client.thumbnail(id))

/**
 * The account's own photos, as this browser has them. It makes no request by itself: `watch` does,
 * for as long as they are shown.
 */
export function useOwnPhotos(): OwnPhotos {
  const fixture = useContext(OwnPhotosContext)
  const [state, setState] = useState(unknownOwnPhotos)
  useEffect(() => {
    if (fixture) return
    const unsubscribe = client.subscribe(() => setState(client.state))
    if (users++ === 0) stop = client.start()
    else setState(client.state)
    return () => {
      unsubscribe()
      if (--users === 0) stop?.()
    }
  }, [fixture])
  return (
    fixture ?? {
      ...state,
      add: client.add,
      bringPhoto: client.bringPhoto,
      clearFailed: client.clearFailed,
      dropPhoto: client.dropPhoto,
      endUndo: client.endUndo,
      keepPhotos: client.keepPhotos,
      openPhoto,
      openThumbnail,
      refresh: client.refresh,
      refreshIfOld: client.refreshIfOld,
      remove: client.remove,
      setFocus: client.setFocus,
      storedPhotos: client.storedPhotos,
      undoDelete: client.undoDelete,
      watch: client.watch,
    }
  )
}
