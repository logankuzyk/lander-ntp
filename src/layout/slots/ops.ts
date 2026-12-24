import { syncedShapes } from '@/sync/shapes'
import { defaultOptions, readOptions } from '@/widgetSystem/options'
import { widgetDefinition } from '@/widgetSystem/registry'

import { newId } from '../id'
import { canAdd, leavesReserve } from '../limit'
import { checkLayout, type Registry, storedLayout } from './check'
import {
  type Added,
  type Changed,
  type Editable,
  type Layout,
  type LayoutWidget,
  type PlacedWidget,
  type Refused,
  type Removed,
  type Slot,
  SLOTS,
} from './types'

export type HasRoom = (slot: Slot, widget: PlacedWidget) => boolean

const refused = (reason: Refused['reason']): Refused => ({ ok: false, reason })
const drawable = (widget: LayoutWidget): widget is Exclude<LayoutWidget, { kind: 'malformed' }> =>
  widget.kind !== 'malformed'

function mutable(editable: Editable): Refused | null {
  return editable.readOnly || editable.layout.readOnly ? refused('read only') : null
}

function idsOf(layout: Layout): string[] {
  return layout.widgets.flatMap((widget) => {
    if (widget.kind !== 'malformed') return [widget.placed.id]
    const id = (widget.raw as { id?: unknown } | null)?.id
    return typeof id === 'string' ? [id] : []
  })
}

function slotsNear(home: Slot): Slot[] {
  const homeIndex = SLOTS.indexOf(home)
  const homeRow = Math.floor(homeIndex / 3)
  const homeColumn = homeIndex % 3
  return [...SLOTS].sort((a, b) => {
    const aIndex = SLOTS.indexOf(a)
    const bIndex = SLOTS.indexOf(b)
    const aDistance =
      Math.abs(Math.floor(aIndex / 3) - homeRow) + Math.abs((aIndex % 3) - homeColumn)
    const bDistance =
      Math.abs(Math.floor(bIndex / 3) - homeRow) + Math.abs((bIndex % 3) - homeColumn)
    return aDistance - bDistance
  })
}

const homeSlot = (type: string): Slot =>
  type === 'weather'
    ? 'top-right'
    : type === 'bookmarks' || type === 'calendar'
      ? 'top-left'
      : type === 'quick-dial'
        ? 'bottom-centre'
        : 'middle-centre'

function waitingFor(
  layout: Layout,
  type: string,
): { options: unknown; waiting?: Layout['waiting'] } {
  const waiting = layout.waiting as Record<string, unknown> | undefined
  if (!waiting || !Object.hasOwn(waiting, type))
    return { options: undefined, waiting: layout.waiting }
  const { [type]: options, ...rest } = waiting
  return { options, ...(Object.keys(rest).length ? { waiting: rest } : {}) }
}

export function add(
  editable: Editable,
  type: string,
  hasRoom: HasRoom,
  registry: Registry = widgetDefinition,
): Added | Refused {
  const blocked = mutable(editable)
  if (blocked) return blocked
  if (!canAdd(editable.layout, editable.limit)) return refused('at limit')
  const definition = registry(type)
  if (!definition) return refused('unknown type')
  const { options: waitingOptions, waiting } = waitingFor(editable.layout, type)
  const options =
    waitingOptions === undefined
      ? (defaultOptions(definition) as Record<string, unknown>)
      : (readOptions(definition, waitingOptions) as Record<string, unknown>)
  const placedBase = { id: newId(idsOf(editable.layout)), options, type }
  const slot = slotsNear(homeSlot(type)).find((candidate) =>
    hasRoom(candidate, { ...placedBase, slot: candidate }),
  )
  if (!slot) return refused('no room anywhere')
  const placed: PlacedWidget = { ...placedBase, slot }
  const stored = storedLayout(editable.layout)
  const nextStored = { ...stored, widgets: [...stored.widgets, placed] }
  if (waiting === undefined) delete nextStored.waiting
  else nextStored.waiting = waiting
  // A free account's few are never near it.
  if (editable.limit?.kind === 'fit' && !leavesReserve(nextStored)) return refused('layout full')
  const next = checkLayout(nextStored, registry)
  return { id: placed.id, layout: next, ok: true }
}

function findIndex(layout: Layout, id: string): number {
  return layout.widgets.findIndex(
    (widget) => widget.kind !== 'malformed' && widget.placed.id === id,
  )
}

function reorderSlot(widgets: LayoutWidget[], slot: Slot, ordered: LayoutWidget[]): LayoutWidget[] {
  let index = 0
  return widgets.map((entry) => {
    if (!drawable(entry) || entry.placed.slot !== slot) return entry
    return ordered[index++]!
  })
}

function addAtSlotOrder(
  widgets: LayoutWidget[],
  widget: LayoutWidget,
  slot: Slot,
  index: number,
): LayoutWidget[] {
  const withWidget = [...widgets, widget]
  const stack = withWidget.filter((entry) => drawable(entry) && entry.placed.slot === slot)
  const target = stack.pop()!
  stack.splice(Math.max(0, Math.min(index, stack.length)), 0, target)
  return reorderSlot(withWidget, slot, stack)
}

export function move(
  editable: Editable,
  id: string,
  slot: Slot,
  index: number,
  hasRoom: HasRoom,
): Changed | Refused {
  const blocked = mutable(editable)
  if (blocked) return blocked
  const oldIndex = findIndex(editable.layout, id)
  if (oldIndex < 0) return refused('not found')
  const old = editable.layout.widgets[oldIndex]!
  if (!drawable(old)) return refused('not found')
  const remainder = editable.layout.widgets.filter((_, at) => at !== oldIndex)
  const targetCount = remainder.filter(
    (entry) => drawable(entry) && entry.placed.slot === slot,
  ).length
  if (slot !== old.placed.slot && !hasRoom(slot, { ...old.placed, slot })) return refused('full')
  const boundedIndex = Math.max(0, Math.min(index, targetCount))
  const currentIndex = editable.layout.widgets
    .slice(0, oldIndex)
    .filter((entry) => drawable(entry) && entry.placed.slot === old.placed.slot).length
  if (slot === old.placed.slot && boundedIndex === currentIndex)
    return { layout: editable.layout, ok: true }
  const widget: LayoutWidget = { ...old, placed: { ...old.placed, slot } }
  const stack = remainder.filter((entry) => drawable(entry) && entry.placed.slot === slot)
  stack.splice(boundedIndex, 0, widget)
  const widgets = reorderSlot(
    editable.layout.widgets.map((entry, at) => (at === oldIndex ? widget : entry)),
    slot,
    stack,
  )
  const unchanged = widgets.every((entry, at) => entry === editable.layout.widgets[at])
  if (unchanged) return { layout: editable.layout, ok: true }
  return { layout: { ...editable.layout, widgets }, ok: true }
}

export function remove(editable: Editable, id: string): Refused | Removed {
  const blocked = mutable(editable)
  if (blocked) return blocked
  const index = findIndex(editable.layout, id)
  if (index < 0) return refused('not found')
  const widget = editable.layout.widgets[index]!
  if (!drawable(widget)) return refused('not found')
  return {
    layout: {
      ...editable.layout,
      widgets: editable.layout.widgets.filter((_, at) => at !== index),
    },
    ok: true,
    removed: {
      index: editable.layout.widgets
        .slice(0, index)
        .filter((entry) => drawable(entry) && entry.placed.slot === widget.placed.slot).length,
      widget: widget.placed,
    },
  }
}

export function restore(
  editable: Editable,
  removed: Removed['removed'],
  hasRoom: HasRoom,
): Changed | Refused {
  const blocked = mutable(editable)
  if (blocked) return blocked
  if (idsOf(editable.layout).includes(removed.widget.id))
    return { layout: editable.layout, ok: true }
  let slot = removed.widget.slot
  if (!hasRoom(slot, removed.widget)) {
    const nearest = slotsNear(slot).find((candidate) =>
      hasRoom(candidate, { ...removed.widget, slot: candidate }),
    )
    if (!nearest) return refused('no room anywhere')
    slot = nearest
  }
  const widget = checkLayout({
    v: syncedShapes.layout.version,
    widgets: [{ ...removed.widget, slot }],
  }).widgets[0]!
  const index = slot === removed.widget.slot ? removed.index : Number.MAX_SAFE_INTEGER
  return {
    layout: {
      ...editable.layout,
      widgets: addAtSlotOrder(editable.layout.widgets, widget, slot, index),
    },
    ok: true,
  }
}

export function setSize(editable: Editable, id: string, size: 'L' | 'M' | 'S'): Changed | Refused {
  const blocked = mutable(editable)
  if (blocked) return blocked
  const index = findIndex(editable.layout, id)
  if (index < 0) return refused('not found')
  const widget = editable.layout.widgets[index]!
  if (!drawable(widget)) return refused('not found')
  const placed = { ...widget.placed }
  if (size === 'M') delete placed.size
  else placed.size = size
  if (JSON.stringify(placed) === JSON.stringify(widget.placed))
    return { layout: editable.layout, ok: true }
  return {
    layout: {
      ...editable.layout,
      widgets: editable.layout.widgets.map((entry, at) =>
        at === index ? { ...widget, placed } : entry,
      ),
    },
    ok: true,
  }
}

export function setOptions(
  editable: Editable,
  id: string,
  options: Record<string, unknown>,
): Changed | Refused {
  const blocked = mutable(editable)
  if (blocked) return blocked
  const index = findIndex(editable.layout, id)
  if (index < 0) return refused('not found')
  const widget = editable.layout.widgets[index]!
  if (!drawable(widget)) return refused('not found')
  if (widget.kind !== 'known') return refused('unknown type')
  const stored = { ...widget.placed.options, ...options }
  const placed = {
    ...widget.placed,
    options: stored,
  }
  return {
    layout: {
      ...editable.layout,
      widgets: editable.layout.widgets.map((entry, at) =>
        at === index
          ? {
              ...widget,
              options: readOptions(widget.definition, stored) as Record<string, unknown>,
              placed,
            }
          : entry,
      ),
    },
    ok: true,
  }
}
