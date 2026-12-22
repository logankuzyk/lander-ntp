import { useEffect } from 'preact/hooks'

import { pruneIcons } from './unusedIcons'

/**
 * Clears away the icons nothing uses (see `pruneIcons`), once for each page, when the stored Layout
 * has arrived. A failure is let be: they stay until the next time.
 */
export function usePruneIcons(loaded: boolean): void {
  useEffect(() => {
    if (loaded) pruneIcons().catch(() => undefined)
  }, [loaded])
}
