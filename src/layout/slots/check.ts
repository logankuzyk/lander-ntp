import { syncedShapes } from '@/sync/shapes'
import { readOptions } from '@/widgetSystem/options'
import { type AnyWidgetDefinition, widgetDefinition } from '@/widgetSystem/registry'

import { fromCells } from './fromCells'
import type { Layout, LayoutWidget, PlacedWidget, Slot, StoredLayout } from './types'
import { SLOTS } from './types'

export type Registry = (type: string) => AnyWidgetDefinition | undefined

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function isLayoutReadable(raw: unknown): boolean {
  return (
    isRecord(raw) &&
    Array.isArray(raw.widgets) &&
    (raw.waiting === undefined || isRecord(raw.waiting))
  )
}

function isPlacedWidget(raw: unknown): raw is PlacedWidget {
  return (
    isRecord(raw) &&
    typeof raw.id === 'string' &&
    raw.id !== '' &&
    typeof raw.type === 'string' &&
    isRecord(raw.options) &&
    SLOTS.includes(raw.slot as Slot) &&
    (raw.size === undefined || raw.size === 'S' || raw.size === 'L')
  )
}

export function layoutWidget(raw: unknown, registry: Registry = widgetDefinition): LayoutWidget {
  if (!isPlacedWidget(raw)) return { kind: 'malformed', raw }
  const definition = registry(raw.type)
  if (!definition) return { kind: 'unknown', placed: raw }
  return {
    definition,
    kind: 'known',
    options: readOptions(definition, raw.options) as Record<string, unknown>,
    placed: raw,
  }
}

export function checkLayout(raw: unknown, registry: Registry = widgetDefinition): Layout {
  if (!isLayoutReadable(raw)) return { extra: {}, readOnly: true, widgets: [] }
  if ((raw as { v?: unknown }).v === undefined || (raw as { v?: unknown }).v === 1)
    return fromCells(raw, registry)
  const { v, waiting, widgets, ...rest } = raw as Record<string, unknown>
  const extra = Object.fromEntries(Object.entries(rest))
  const taken = new Set<string>()
  const checked = (widgets as unknown[]).map((entry) => {
    const widget = layoutWidget(entry, registry)
    if (widget.kind === 'malformed') return widget
    if (taken.has(widget.placed.id)) return { kind: 'malformed', raw: entry } as const
    taken.add(widget.placed.id)
    return widget
  })
  return {
    extra,
    readOnly:
      v !== undefined &&
      (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > syncedShapes.layout.version),
    ...(waiting === undefined ? {} : { waiting: waiting as Layout['waiting'] }),
    widgets: checked,
  }
}

export function storedLayout(layout: Layout): StoredLayout {
  return {
    ...layout.extra,
    v: syncedShapes.layout.version,
    widgets: layout.widgets.map((widget) =>
      widget.kind === 'malformed' ? (widget.raw as PlacedWidget) : widget.placed,
    ),
    ...(layout.waiting === undefined ? {} : { waiting: layout.waiting }),
  }
}
