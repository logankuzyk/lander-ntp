/** The nine Slots, in reading order. */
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
export type Column = 'centre' | 'left' | 'right'
export type Row = 'bottom' | 'middle' | 'top'
export type Box = { height: number; width: number; x: number; y: number }
export type ArrangeItem = { height: number; quickDial: boolean; width: number }
export type ArrangeInput = {
  page: { height: number; width: number }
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

export const STACK_GAP = 24
export const PAGE_MARGIN = 20
export const MIN_SCALE = 0.6
const COLUMNS: Column[] = ['left', 'centre', 'right']
const ROWS: Row[] = ['top', 'middle', 'bottom']
const EPSILON = 1e-7

function slot(row: Row, column: Column): Slot {
  return `${row}-${column}` as Slot
}

function itemGroups(
  items: readonly ArrangeItem[],
  column: Column,
  pageWidth: number,
): ArrangeItem[][] {
  const groups: ArrangeItem[][] = []
  const dialWidth = Math.max(0, pageWidth / 3 - 2 * PAGE_MARGIN)
  for (let i = 0; i < items.length;) {
    const item = items[i]!
    if (!item.quickDial || column !== 'centre') {
      groups.push([item])
      i++
      continue
    }
    const run: ArrangeItem[] = []
    let width = 0
    while (i < items.length && items[i]!.quickDial) {
      const next = items[i]!
      const nextWidth = next.width * MIN_SCALE
      const required = run.length ? width + STACK_GAP + nextWidth : nextWidth
      if (run.length && required > dialWidth + EPSILON) break
      run.push(next)
      width = required
      i++
    }
    groups.push(run)
  }
  return groups
}

function measureStack(items: readonly ArrangeItem[], column: Column, pageWidth: number) {
  const groups = itemGroups(items, column, pageWidth)
  if (!groups.length) return { groups, height: 0, heightGaps: 0, width: 0, widthGaps: 0 }
  let width = 0
  let height = 0
  let widthGaps = 0
  for (const group of groups) {
    width = Math.max(
      width,
      group.reduce((sum, item) => sum + item.width, 0),
    )
    widthGaps = Math.max(widthGaps, STACK_GAP * (group.length - 1))
    height += Math.max(...group.map((item) => item.height))
  }
  return {
    groups,
    height,
    heightGaps: STACK_GAP * Math.max(0, groups.length - 1),
    width,
    widthGaps,
  }
}

function axisScale(
  lengths: [number, number, number],
  available: number,
  gaps: [number, number, number] = [0, 0, 0],
): number {
  const [start, middle, end] = lengths
  let required = 1
  const bound = (room: number, demand: number) => {
    if (demand > 0) required = Math.min(required, room / demand)
  }
  bound(available - gaps[0], start)
  bound(available - gaps[2], end)
  bound(available - gaps[1], middle)
  if (middle > 0) {
    if (start > 0) bound(available / 2 - STACK_GAP - gaps[0] - gaps[1] / 2, start + middle / 2)
    if (end > 0) bound(available / 2 - STACK_GAP - gaps[2] - gaps[1] / 2, end + middle / 2)
  } else if (start > 0 && end > 0) {
    bound(available - STACK_GAP - gaps[0] - gaps[2], start + end)
  }
  return Math.min(1, Math.max(MIN_SCALE, required))
}

function axisRequired(lengths: [number, number, number], gaps: [number, number, number]): number {
  const [start, middle, end] = lengths
  const [startGap, middleGap, endGap] = gaps
  let required = Math.max(
    start * MIN_SCALE + startGap,
    middle * MIN_SCALE + middleGap,
    end * MIN_SCALE + endGap,
  )
  if (middle > 0) {
    if (start > 0)
      required = Math.max(
        required,
        2 * (start * MIN_SCALE + startGap + STACK_GAP + (middle * MIN_SCALE + middleGap) / 2),
      )
    if (end > 0)
      required = Math.max(
        required,
        2 * (end * MIN_SCALE + endGap + STACK_GAP + (middle * MIN_SCALE + middleGap) / 2),
      )
  } else if (start > 0 && end > 0) {
    required = Math.max(required, (start + end) * MIN_SCALE + startGap + endGap + STACK_GAP)
  }
  return required
}

function emptyStack(): ArrangedStack {
  return { box: { height: 0, width: 0, x: 0, y: 0 }, items: [], scale: 1 }
}

export function arrange(input: ArrangeInput): Arrangement {
  const stacks = Object.fromEntries(
    SLOTS.map((name) => [name, input.stacks[name] ?? []]),
  ) as Record<Slot, readonly ArrangeItem[]>
  const content = { ...input.page }
  const measures = Object.fromEntries(
    SLOTS.map((name) => {
      const [, column] = name.split('-') as [Row, Column]
      return [name, measureStack(stacks[name], column, content.width)]
    }),
  ) as Record<Slot, ReturnType<typeof measureStack>>
  for (const column of COLUMNS) {
    const lengths = ROWS.map((row) => measures[slot(row, column)].height) as [
      number,
      number,
      number,
    ]
    const gaps = ROWS.map((row) => measures[slot(row, column)].heightGaps) as [
      number,
      number,
      number,
    ]
    content.height = Math.max(content.height, axisRequired(lengths, gaps) + PAGE_MARGIN * 2)
  }
  for (const row of ROWS) {
    const lengths = COLUMNS.map((column) => measures[slot(row, column)].width) as [
      number,
      number,
      number,
    ]
    const gaps = COLUMNS.map((column) => measures[slot(row, column)].widthGaps) as [
      number,
      number,
      number,
    ]
    content.width = Math.max(content.width, axisRequired(lengths, gaps) + PAGE_MARGIN * 2)
  }

  const contentColumns = Object.fromEntries(
    COLUMNS.map((column) => [
      column,
      axisScale(
        ROWS.map((row) => measures[slot(row, column)].height) as [number, number, number],
        Math.max(0, content.height - 2 * PAGE_MARGIN),
        ROWS.map((row) => measures[slot(row, column)].heightGaps) as [number, number, number],
      ),
    ]),
  ) as Record<Column, number>
  const contentRows = Object.fromEntries(
    ROWS.map((row) => [
      row,
      axisScale(
        COLUMNS.map((column) => measures[slot(row, column)].width) as [number, number, number],
        Math.max(0, content.width - 2 * PAGE_MARGIN),
        COLUMNS.map((column) => measures[slot(row, column)].widthGaps) as [number, number, number],
      ),
    ]),
  ) as Record<Row, number>

  const result = Object.fromEntries(SLOTS.map((name) => [name, emptyStack()])) as Record<
    Slot,
    ArrangedStack
  >
  for (const row of ROWS) {
    for (const column of COLUMNS) {
      const name = slot(row, column)
      const measure = measures[name]
      if (!measure.groups.length) continue
      const scale = Math.min(contentColumns[column], contentRows[row])
      const width = measure.width * scale
      const height = measure.height * scale + measure.heightGaps
      const x =
        column === 'left'
          ? PAGE_MARGIN
          : column === 'right'
            ? content.width - PAGE_MARGIN - width
            : (content.width - width) / 2
      const y =
        row === 'top'
          ? PAGE_MARGIN
          : row === 'bottom'
            ? content.height - PAGE_MARGIN - height
            : (content.height - height) / 2
      let groupY = y
      const placed: ArrangedItem[] = []
      for (const group of measure.groups) {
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
        groupY += Math.max(...group.map((item) => item.height * scale)) + STACK_GAP
      }
      result[name] = { box: { height, width, x, y }, items: placed, scale }
    }
  }
  return { columns: contentColumns, content, rows: contentRows, stacks: result }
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
