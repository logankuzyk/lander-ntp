import { type Slot, SLOTS } from './slots/types'

export { SLOTS } from './slots/types'
export type { Slot } from './slots/types'
export type Column = 'centre' | 'left' | 'right'
export type Row = 'bottom' | 'middle' | 'top'
export type Box = { height: number; width: number; x: number; y: number }
export type ArrangeItem = { height: number; quickDial: boolean; width: number }
/** Items are ordered from their Slot's edge: bottom first for bottom Slots, top first otherwise. */
export type ArrangeInput = {
  /**
   * The room there is, and the line the middle row is centred on: half way down unless it says.
   * The page's own middle is lower than that, as the Bottom bar is outside its `height`.
   */
  page: { height: number; middle?: number; width: number }
  stacks: Partial<Record<Slot, readonly ArrangeItem[]>>
}
export type ArrangedItem = { box: Box; quickDial: boolean; scale: number }
export type ArrangedStack = { box: Box; items: ArrangedItem[]; scale: number }
export type Arrangement = {
  columns: Record<Column, number>
  content: { height: number; width: number }
  rows: Record<Row, number>
  stacks: Record<Slot, ArrangedStack>
}
export type Change = {
  from?: { index: number; slot: Slot }
  index: number
  item: ArrangeItem
  slot: Slot
}

type Demand = { gap: number; size: number }
type AxisStack = { groups: readonly Demand[] }
type AxisLayout = { minimumLength: number; scale: number }
type Measure = {
  groups: ArrangeItem[][]
  height: number
  heightGap: number
  widths: Demand[]
}

export const STACK_GAP = 24
/** From the page's sides, and from its top and the Bottom bar: where v0.2.3 had the Weather. */
export const PAGE_MARGIN = { x: 20, y: 16 } as const
export const MIN_SCALE = 0.6
const COLUMNS: Column[] = ['left', 'centre', 'right']
const ROWS: Row[] = ['top', 'middle', 'bottom']
const EPSILON = 1e-7

function slot(row: Row, column: Column): Slot {
  return `${row}-${column}` as Slot
}

/**
 * The scale and smallest required length for three stacks aligned on one axis. The middle one is
 * centred `offset` past the middle of what is available.
 */
function axisLayout(
  [start, middle, end]: [AxisStack, AxisStack, AxisStack],
  available: number,
  offset = 0,
): AxisLayout {
  let scale = 1
  let minimumLength = 0
  /** `size * scale + gap` fits in `share` of what is available, less `taken`. */
  const constrain = ({ gap, size }: Demand, share = 1, taken = 0) => {
    minimumLength = Math.max(minimumLength, (size * MIN_SCALE + gap + taken) / share)
    if (size > 0) scale = Math.min(scale, (available * share - taken - gap) / size)
  }

  for (const group of [...start.groups, ...end.groups]) constrain(group)
  for (const centre of middle.groups) {
    constrain(centre, 1, 2 * Math.abs(offset))
    // Each side has half of what is available, and half of the middle stack is in it.
    const beside = (side: Demand, taken: number) =>
      constrain(
        { gap: side.gap + STACK_GAP + centre.gap / 2, size: side.size + centre.size / 2 },
        1 / 2,
        taken,
      )
    for (const side of start.groups) beside(side, -offset)
    for (const side of end.groups) beside(side, offset)
  }
  if (!middle.groups.length) {
    for (const first of start.groups) {
      for (const last of end.groups) {
        constrain({ gap: first.gap + last.gap + STACK_GAP, size: first.size + last.size })
      }
    }
  }
  return { minimumLength, scale: Math.min(1, Math.max(MIN_SCALE, scale)) }
}

function maxDemand(groups: readonly Demand[]): number {
  return Math.max(0, ...groups.map(({ gap, size }) => size + gap))
}

function dialRoom(pageWidth: number, left: Measure, right: Measure): number {
  const usable = Math.max(0, pageWidth - PAGE_MARGIN.x * 2)
  const leftWidth = maxDemand(left.widths)
  const rightWidth = maxDemand(right.widths)
  let room = usable
  if (leftWidth > 0) room = Math.min(room, usable - 2 * (leftWidth + STACK_GAP))
  if (rightWidth > 0) room = Math.min(room, usable - 2 * (rightWidth + STACK_GAP))
  if (leftWidth > 0 && rightWidth > 0) {
    room = Math.min(room, usable - leftWidth - rightWidth - 2 * STACK_GAP)
  }
  return Math.max(0, room)
}

function itemGroups(items: readonly ArrangeItem[], column: Column, room: number): ArrangeItem[][] {
  const groups: ArrangeItem[][] = []
  for (let index = 0; index < items.length;) {
    const item = items[index]!
    if (!item.quickDial || column !== 'centre') {
      groups.push([item])
      index++
      continue
    }
    const run: ArrangeItem[] = []
    let width = 0
    while (index < items.length && items[index]!.quickDial) {
      const next = items[index]!
      const nextWidth = next.width
      const required = run.length ? width + STACK_GAP + nextWidth : nextWidth
      if (run.length && required > room + EPSILON) break
      run.push(next)
      width = required
      index++
    }
    groups.push(run)
  }
  return groups
}

function measure(items: readonly ArrangeItem[], column: Column, room: number): Measure {
  const groups = itemGroups(items, column, room)
  let height = 0
  for (const group of groups) height += Math.max(...group.map((item) => item.height))
  return {
    groups,
    height,
    heightGap: STACK_GAP * Math.max(0, groups.length - 1),
    widths: groups.map((group) => ({
      gap: STACK_GAP * Math.max(0, group.length - 1),
      size: group.reduce((sum, item) => sum + item.width, 0),
    })),
  }
}

function verticalAxis(measurement: Measure): AxisStack {
  return {
    groups: measurement.groups.length
      ? [{ gap: measurement.heightGap, size: measurement.height }]
      : [],
  }
}

function columnStacks(
  column: Column,
  measures: Record<Slot, Measure>,
): [AxisStack, AxisStack, AxisStack] {
  return [
    verticalAxis(measures[slot('top', column)]),
    verticalAxis(measures[slot('middle', column)]),
    verticalAxis(measures[slot('bottom', column)]),
  ]
}

function rowStacks(row: Row, measures: Record<Slot, Measure>): [AxisStack, AxisStack, AxisStack] {
  return [
    { groups: measures[slot(row, 'left')].widths },
    { groups: measures[slot(row, 'centre')].widths },
    { groups: measures[slot(row, 'right')].widths },
  ]
}

function emptyStack(): ArrangedStack {
  return { box: { height: 0, width: 0, x: 0, y: 0 }, items: [], scale: 1 }
}

export function arrange(input: ArrangeInput): Arrangement {
  const items = Object.fromEntries(SLOTS.map((name) => [name, input.stacks[name] ?? []])) as Record<
    Slot,
    readonly ArrangeItem[]
  >
  const sideMeasures = Object.fromEntries(
    SLOTS.map((name) => {
      const [, column] = name.split('-') as [Row, Column]
      return [name, column === 'centre' ? null : measure(items[name], column, 0)]
    }),
  ) as Record<Slot, Measure | null>
  const measures = Object.fromEntries(
    SLOTS.map((name) => {
      const [row, column] = name.split('-') as [Row, Column]
      if (column !== 'centre') return [name, sideMeasures[name]!]
      return [
        name,
        measure(
          items[name],
          column,
          dialRoom(
            input.page.width,
            sideMeasures[slot(row, 'left')]!,
            sideMeasures[slot(row, 'right')]!,
          ),
        ),
      ]
    }),
  ) as Record<Slot, Measure>

  const { height, middle = height / 2, width } = input.page
  const offset = middle - height / 2
  const content = { height, width }
  for (const column of COLUMNS) {
    const result = axisLayout(
      columnStacks(column, measures),
      Math.max(0, content.height - 2 * PAGE_MARGIN.y),
      offset,
    )
    content.height = Math.max(content.height, result.minimumLength + 2 * PAGE_MARGIN.y)
  }
  for (const row of ROWS) {
    const result = axisLayout(
      rowStacks(row, measures),
      Math.max(0, content.width - 2 * PAGE_MARGIN.x),
    )
    content.width = Math.max(content.width, result.minimumLength + 2 * PAGE_MARGIN.x)
  }

  const columns = Object.fromEntries(
    COLUMNS.map((column) => [
      column,
      axisLayout(
        columnStacks(column, measures),
        Math.max(0, content.height - 2 * PAGE_MARGIN.y),
        offset,
      ).scale,
    ]),
  ) as Record<Column, number>
  const rows = Object.fromEntries(
    ROWS.map((row) => [
      row,
      axisLayout(rowStacks(row, measures), Math.max(0, content.width - 2 * PAGE_MARGIN.x)).scale,
    ]),
  ) as Record<Row, number>

  const result = Object.fromEntries(SLOTS.map((name) => [name, emptyStack()])) as Record<
    Slot,
    ArrangedStack
  >
  for (const row of ROWS) {
    for (const column of COLUMNS) {
      const name = slot(row, column)
      const measurement = measures[name]
      if (!measurement.groups.length) continue
      const scale = Math.min(columns[column], rows[row])
      const width = Math.max(0, ...measurement.widths.map(({ gap, size }) => size * scale + gap))
      const height = measurement.height * scale + measurement.heightGap
      const x =
        column === 'left'
          ? PAGE_MARGIN.x
          : column === 'right'
            ? content.width - PAGE_MARGIN.x - width
            : (content.width - width) / 2
      const y =
        row === 'top'
          ? PAGE_MARGIN.y
          : row === 'bottom'
            ? content.height - PAGE_MARGIN.y - height
            : (content.height - height) / 2 + offset
      let groupY = row === 'bottom' ? y + height : y
      const placed: ArrangedItem[] = []
      for (const group of measurement.groups) {
        const groupHeight = Math.max(...group.map((item) => item.height * scale))
        if (row === 'bottom') groupY -= groupHeight
        const groupWidth =
          group.reduce((sum, item) => sum + item.width * scale, 0) + STACK_GAP * (group.length - 1)
        let itemX =
          column === 'left'
            ? x
            : column === 'right'
              ? x + width - groupWidth
              : x + (width - groupWidth) / 2
        for (const item of group) {
          const itemWidth = item.width * scale
          const itemHeight = item.height * scale
          placed.push({
            box: { height: itemHeight, width: itemWidth, x: itemX, y: groupY },
            quickDial: item.quickDial,
            scale,
          })
          itemX += itemWidth + STACK_GAP
        }
        if (row === 'bottom') groupY -= STACK_GAP
        else groupY += groupHeight + STACK_GAP
      }
      result[name] = { box: { height, width, x, y }, items: placed, scale }
    }
  }
  return { columns, content, rows, stacks: result }
}

export function fits(
  stacks: ArrangeInput['stacks'],
  page: ArrangeInput['page'],
  change: Change,
): boolean {
  const before = arrange({ page, stacks })
  const next = Object.fromEntries(SLOTS.map((name) => [name, [...(stacks[name] ?? [])]])) as Record<
    Slot,
    ArrangeItem[]
  >
  if (change.from) next[change.from.slot].splice(change.from.index, 1)
  const index = Math.max(0, Math.min(change.index, next[change.slot].length))
  next[change.slot].splice(index, 0, change.item)
  const after = arrange({ page, stacks: next })
  return (
    COLUMNS.every((column) => after.columns[column] + EPSILON >= before.columns[column]) &&
    ROWS.every((row) => after.rows[row] + EPSILON >= before.rows[row]) &&
    after.content.width <= before.content.width + EPSILON &&
    after.content.height <= before.content.height + EPSILON
  )
}
