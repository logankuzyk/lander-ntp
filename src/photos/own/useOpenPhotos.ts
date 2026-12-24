import { useEffect, useMemo, useRef } from 'preact/hooks'

import type { OpenedPhoto, OwnPhotos } from './context'

type Open = { opened?: OpenedPhoto; opening: Promise<boolean> }

/**
 * The own photos this page has at an address, each once. The page gives their addresses back when it
 * has moved on from them, and all of them as it goes.
 */
export function useOpenPhotos(openPhoto: OwnPhotos['openPhoto']) {
  const latest = useRef(openPhoto)
  latest.current = openPhoto
  const photos = useRef(new Map<string, Open>())
  const isOver = useRef(false)

  const actions = useMemo(() => {
    const all = photos.current
    const release = (id: string) => {
      all.get(id)?.opened?.release()
      all.delete(id)
    }
    return {
      /** Says whether the photo has an address now. */
      open: (id: string): Promise<boolean> => {
        const open = all.get(id)
        if (open) return open.opening
        const entry: Open = {
          opening: latest.current(id).then((opened) => {
            // Released while it was on its way.
            if (isOver.current || all.get(id) !== entry) {
              opened?.release()
              return false
            }
            if (opened) entry.opened = opened
            else all.delete(id)
            return opened !== null
          }),
        }
        all.set(id, entry)
        return entry.opening
      },
      release,
      releaseAll: () => [...all.keys()].forEach(release),
      /** Releases those that have an address, but for this one. */
      releaseOthers: (id: string | null) => {
        for (const [other, { opened }] of all) if (opened && other !== id) release(other)
      },
      urlOf: (id: string) => all.get(id)?.opened?.url,
    }
  }, [])

  useEffect(() => {
    isOver.current = false
    return () => {
      isOver.current = true
      actions.releaseAll()
    }
  }, [actions])
  return actions
}
