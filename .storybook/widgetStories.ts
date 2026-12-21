import { type Cells, type WidgetSizes } from '@/widgetSystem/definition'

/** The declared sizes a Widget may have. */
export function allWidgetSizes(sizes: WidgetSizes): Cells[] {
  return [sizes.S, sizes.M, sizes.L]
}
