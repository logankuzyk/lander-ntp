import { defaultOptions, readOptions, writeOptions } from '@/widgetSystem/options'
import { widgetDefinition } from '@/widgetSystem/registry'

import { newId } from '../id'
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
  const [homeRow, homeColumn] = [SLOTS.indexOf(home) / 3, SLOTS.indexOf(home) % 3]
  const rank = (slot: Slot) => {
    const index = SLOTS.indexOf(slot)
    const row = Math.floor(index / 3)
    const column = index % 3
    const rowTie = row === 0 ? 0 : row === 2 ? 1 : 2
    return [Math.abs(row - homeRow) + Math.abs(column - homeColumn), rowTie, column]
  }
  return [...SLOTS].sort((a, b) => {
    const ar = rank(a)
    const br = rank(b)
    return ar[0]! - br[0]! || ar[1]! - br[1]! || ar[2]! - br[2]!
  })
}

const homeSlot = (type: string): Slot =>
  type === 'weather'
    ? 'top-right'
    : type === 'bookmarks'
      ? 'top-left'
      : type === 'quick-dial'
        ? 'bottom-centre'
        : 'middle-centre'

const count = (layout: Layout) => layout.widgets.filter(drawable).length
const WIDGET_LIMIT = 8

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
  if (count(editable.layout) >= WIDGET_LIMIT) return refused('at limit')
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
  const widget = checkLayout({ v: 2, widgets: [{ ...removed.widget, slot }] }).widgets[0]!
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
  const placed = {
    ...widget.placed,
    options: writeOptions(widget.definition, widget.placed.options, options),
  }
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
