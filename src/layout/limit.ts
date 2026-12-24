import type { Layout } from './slots'

/** Each drawable Widget counts once, whatever its size. */
export const WIDGET_LIMIT: number | null = 8

export function drawnCount(layout: Layout): number {
  return layout.widgets.filter((widget) => widget.kind !== 'malformed').length
}

export function canAdd(layout: Layout, limit: number | null = WIDGET_LIMIT): boolean {
  return limit === null || drawnCount(layout) < limit
}
