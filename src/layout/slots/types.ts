import type { syncedShapes } from '@/sync/shapes'
import type { ClockOptions } from '@/widgets/Clock/definition'
import type { WeatherOptions } from '@/widgets/Weather/definition'
import type { AnyWidgetDefinition } from '@/widgetSystem/registry'

import type { WidgetLimit } from '../limit'

export type WaitingOptions = { clock?: ClockOptions; weather?: WeatherOptions }

export const SLOTS = [
  'top-left',
  'top-centre',
  'top-right',
  'middle-left',
  'middle-centre',
  'middle-right',
  'bottom-left',
  'bottom-centre',
  'bottom-right',
] as const

export type Slot = (typeof SLOTS)[number]
export type SlotSize = 'L' | 'S'

export type PlacedWidget = {
  id: string
  options: Record<string, unknown>
  size?: SlotSize
  slot: Slot
  type: string
}

export type StoredLayout = {
  v: typeof syncedShapes.layout.version
  waiting?: WaitingOptions
  widgets: PlacedWidget[]
}

export type KnownWidget = {
  definition: AnyWidgetDefinition
  kind: 'known'
  options: Record<string, unknown>
  placed: PlacedWidget
}

export type UnknownWidget = { kind: 'unknown'; placed: PlacedWidget }
export type MalformedWidget = { kind: 'malformed'; raw: unknown }
export type LayoutWidget = KnownWidget | MalformedWidget | UnknownWidget

export type Layout = {
  extra: Record<string, unknown>
  readOnly: boolean
  waiting?: WaitingOptions
  widgets: LayoutWidget[]
}

/** `limit` is what the account allows, and what a free one does when left out. */
export type Editable = { layout: Layout; limit?: WidgetLimit; readOnly?: boolean }
export type Refusal =
  | 'at limit'
  | 'full'
  | 'layout full'
  | 'no room anywhere'
  | 'not found'
  | 'read only'
  | 'unknown type'
export type Changed = { layout: Layout; ok: true }
export type Refused = { ok: false; reason: Refusal }
export type Added = Changed & { id: string }
export type Removed = Changed & { removed: { index: number; widget: PlacedWidget } }
