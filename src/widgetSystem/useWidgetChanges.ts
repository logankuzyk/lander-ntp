import { useRef } from 'preact/hooks'

import type { Place } from '@/components/Slots/place'
import { type Layout, move, type PlacedWidget, setOptions, setSize } from '@/layout/slots'

import type { WidgetSize } from './definition'

/** The Widget this Layout stores under `id`, if this version can place it. */
function placedIn(layout: Layout, id: string): PlacedWidget | undefined {
  for (const widget of layout.widgets) {
    if (widget.kind !== 'malformed' && widget.placed.id === id) return widget.placed
  }
  return undefined
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Whether two stored values are the same, whatever order an object's keys are in. */
function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => same(item, b[index]))
  }
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a)
    return (
      keys.length === Object.keys(b).length && keys.every((key) => key in b && same(a[key], b[key]))
    )
  }
  return a === b
}

type Options = {
  /** Whether the Layout may be changed: not when a newer version wrote it. */
  canChange: boolean
  /** Saves the whole Layout (`useLayout`'s `commit`), once for each change made. */
  commit: (next: Layout) => Promise<unknown> | void
  layout: Layout
  /** Whether the stored Layout has arrived: until it has, nothing is committed (see `useLayout`). */
  loaded: boolean
}

/**
 * Saves a change to a Widget's options, size or place, wherever it is made (its popover, the
 * settings). Each is laid over what is stored for the Widget and the whole Layout is committed in
 * one save, which writes `sync:layout` and nothing else. A change that changes nothing is not
 * saved, and nor is any before the stored Layout has arrived or while it may not be changed.
 *
 * What each change starts from is the Layout as of the last change made, so a second change before
 * the page has drawn the first still has it. Each render brings it up to date.
 */
export function useWidgetChanges({ canChange, commit, layout, loaded }: Options) {
  const latest = useRef(layout)
  latest.current = layout

  /** Whether it was saved. If it was not, the next change starts from what was there before. */
  const save = async (base: Layout, next: Layout): Promise<boolean> => {
    latest.current = next
    const outcome = commit(next)
    if (!outcome) return true
    const saved = await outcome
    const isSaved = saved === 'saved' || saved === 'superseded'
    if (!isSaved && latest.current === next) latest.current = base
    return isSaved
  }

  const changeOptions = async (id: string, next: Record<string, unknown>): Promise<boolean> => {
    const base = latest.current
    const result = setOptions({ layout: base, readOnly: !canChange || !loaded }, id, next)
    if (!result.ok) return false
    if (same(placedIn(base, id)?.options, placedIn(result.layout, id)?.options)) return true
    return save(base, result.layout)
  }

  const changeSize = (id: string, size: WidgetSize) => {
    const base = latest.current
    const result = setSize({ layout: base, readOnly: !canChange || !loaded }, id, size)
    if (result.ok && result.layout !== base) void save(base, result.layout)
  }

  /** Whether it was saved there; null when it did not go, as when `hasRoom` says there is none. */
  const changePlace = (
    id: string,
    { index, slot }: Place,
    hasRoom: () => boolean,
  ): Promise<boolean> | null => {
    const base = latest.current
    const result = move({ layout: base, readOnly: !canChange || !loaded }, id, slot, index, hasRoom)
    if (!result.ok || result.layout === base) return null
    return save(base, result.layout)
  }

  return { changeOptions, changePlace, changeSize }
}
