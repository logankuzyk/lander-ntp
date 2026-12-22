import { useEffect, useMemo, useState } from 'preact/hooks'

import { iconItem } from './iconStorage'

/**
 * Watches one synced icon item so data arriving on another device appears without a reload. Undefined
 * until it has been read, and null when there is none (yet).
 */
export function useIcon(id: string | null): string | null | undefined {
  const item = useMemo(() => (id ? iconItem(id) : null), [id])
  const [read, setRead] = useState<{ data: string | null; item: typeof item } | null>(null)
  useEffect(() => {
    if (!item) return
    let active = true
    // A change can land before the first read resolves; the read is older, so it loses.
    let changed = false
    void item
      .read()
      .then(({ value }) => active && !changed && setRead({ data: value.data || null, item }))
    const unwatch = item.watch((value) => {
      changed = true
      if (active) setRead({ data: value?.data || null, item })
    })
    return () => {
      active = false
      unwatch()
    }
  }, [item])
  if (!item) return null
  // What was read for the icon before this one says nothing of it.
  return read?.item === item ? read.data : undefined
}
