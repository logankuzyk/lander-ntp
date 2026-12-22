import { useEffect } from 'preact/hooks'
import { storage } from 'wxt/utils/storage'

import { pruneIcons } from './unusedIcons'

/**
 * Clears away the icons nothing uses (see `pruneIcons`): when the stored Layout has arrived, and
 * each time it changes, so that an icon it starts to use begins its day again if it is let go of.
 * One run at a time. A failure is let be: they stay until the next time.
 */
export function usePruneIcons(loaded: boolean): void {
  useEffect(() => {
    if (!loaded) return
    let last = Promise.resolve()
    const prune = () => void (last = last.then(() => pruneIcons()).catch(() => undefined))
    prune()
    return storage.watch('sync:layout', prune)
  }, [loaded])
}
