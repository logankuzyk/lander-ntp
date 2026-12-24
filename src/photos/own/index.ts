import { useContext, useEffect, useState } from 'preact/hooks'

import { account } from '@/account/account'

import { OwnPhotosClient, unknownOwnPhotos } from './client'
import { type OwnPhotos, OwnPhotosContext } from './context'

export type { UploadError } from './client'
export type { OwnPhotos } from './context'

const client = new OwnPhotosClient({ account })
let users = 0
let stop: (() => void) | undefined

const openThumbnail: OwnPhotos['openThumbnail'] = async (id) => {
  const file = await client.thumbnail(id)
  if (!file) return null
  const url = URL.createObjectURL(file)
  return { release: () => URL.revokeObjectURL(url), url }
}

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
      clearFailed: client.clearFailed,
      endUndo: client.endUndo,
      openThumbnail,
      refresh: client.refresh,
      remove: client.remove,
      undoDelete: client.undoDelete,
      watch: client.watch,
    }
  )
}
