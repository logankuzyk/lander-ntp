import type { Capabilities } from '@/billing/shared/capabilities'
import { FREE } from '@/billing/shared/plans'
import { itemBytes } from '@/sync/shapes'

import type { Layout } from './slots'

/** How many Widgets an account may have: a count, or as many as the page has room for. */
export type WidgetLimit = Capabilities['widgets']

/** Each drawable Widget counts once, whatever its size. */
export const FREE_LIMIT = { kind: 'count', max: FREE.widgets } as const satisfies WidgetLimit

/**
 * Browser sync takes no item of more bytes. The rest is for what comes after an add, such as a longer
 * name in a Widget's options, so that no other change of a full Layout is refused.
 */
export const LAYOUT_BYTES = 8192 - 1024

export function drawnCount(layout: Layout): number {
  return layout.widgets.filter((widget) => widget.kind !== 'malformed').length
}

/** Whether the count allows another Widget. Room and bytes are asked when there is one to add. */
export function canAdd(layout: Layout, limit: WidgetLimit = FREE_LIMIT): boolean {
  return limit.kind === 'fit' || drawnCount(layout) < limit.max
}

/** Whether a Layout, as it is stored, leaves the reserve. */
export const leavesReserve = (stored: unknown): boolean =>
  itemBytes('layout', stored) <= LAYOUT_BYTES
