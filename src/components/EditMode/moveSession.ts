import { collides, COLS, drawnRects, type Rect, ROWS } from '@/layout/geometry'
import { type Editable, moveWidget, placeWidget } from '@/layout/ops'
import type { Layout } from '@/layout/types'
import type { Cells } from '@/widgetSystem/definition'
import { smallestSize } from '@/widgetSystem/definition'
import type { AnyWidgetDefinition } from '@/widgetSystem/registry'

import type { Grip } from './grips'

/**
 * A point on the Grid in cells, counted from its top left corner: (0, 0) is that corner, (1, 0)
 * the line between columns 1 and 2. Fractions are how far into a cell. The adapter turns what the
 * pointer reports in pixels into this, so nothing here knows about the screen.
 */
export type Point = { col: number; row: number }

/**
 * What a Widget being moved and a Widget being resized have in common: which Widget, where it
 * was and what the others take, and where it would end up if dropped now.
 */
type Held = {
  /** How far into the Widget the pointer was when it was picked up, in cells. */
  readonly grab: Point
  readonly id: string
  /** Where the Widget was drawn when it was picked up, and goes back to. */
  readonly origin: Rect
  /** Where every other Widget is drawn, which the Widget may not take cells of. */
  readonly others: readonly Rect[]
  /** Where it would land if dropped now: whole cells, wholly on the Grid. */
  readonly place: Rect
  /** Whether the Widget may land there. False over another Widget. */
  readonly valid: boolean
}

/**
 * A Widget being moved, from the press to the drop. It is a value: every step gives the next
 * one, and none changes the one it was given or the Layout.
 */
export type MoveSession = Held & {
  /** Where the Widget is under the pointer: the corner of the pick-up, so it does not jump. */
  readonly at: Point
  readonly kind: 'move'
}

/**
 * A Widget being resized by one of its eight grips: the same machine, with the opposite sides
 * fixed and the size changing. `grab` is how far the pointer was from the moving side at pick-up,
 * so the Widget does not jump. `place` is the snapped size and position, refused when disallowed.
 */
export type ResizeSession = Held & {
  /** The Widget's definition, which its smallest and largest sizes are read from. */
  readonly definition: AnyWidgetDefinition
  /** The Layout ops validate each pointer target against the Layout at pick-up. */
  readonly editable?: Editable
  /** The sides that follow the pointer; the opposite sides stay fixed. */
  readonly grip: Grip
  readonly kind: 'resize'
  readonly options: Record<string, unknown>
  /** Keyboard resize keeps its existing clamp-at-limits behavior; pointer grips refuse overshoot. */
  readonly rejectLimits: boolean
  /**
   * The size under the pointer, in cells and not snapped, kept between the Widget's smallest and
   * largest and on the Grid: what the Widget is drawn at while it follows the pointer.
   */
  readonly size: Cells
}

/** A Widget in the air, held by its body (a move) or by a grip (a resize). */
export type Session = MoveSession | ResizeSession

/** Where the Grid is on the screen, in pixels: what `getBoundingClientRect` says of it. */
export type GridBox = { height: number; left: number; top: number; width: number }

/**
 * Where a pointer at `client` (pixels, as the browser reports it) is on the Grid, in cells.
 * Null when the Grid has no size to count cells by (it is not on the screen).
 */
export function toCells(client: { x: number; y: number }, grid: GridBox): Point | null {
  if (grid.width <= 0 || grid.height <= 0) return null
  return {
    col: ((client.x - grid.left) / grid.width) * COLS,
    row: ((client.y - grid.top) / grid.height) * ROWS,
  }
}

const between = (value: number, least: number, most: number) =>
  Math.min(Math.max(value, least), most)

/**
 * Picks up the Widget with this id, with the pointer at `pointer`. Nothing where the Layout may
 * not be changed, or there is no such Widget, or it has no place to be drawn: that is nothing to
 * drag. A Widget of a type this version does not know can be picked up.
 */
export function pickUp(
  { layout, readOnly }: Editable,
  id: string,
  pointer: Point,
): MoveSession | null {
  if (readOnly) return null
  const drawn = drawnRects(layout)
  const mine = drawn.find(({ widget }) => widget.placed.id === id)
  if (!mine) return null
  const { rect } = mine
  return {
    at: { col: rect.col - 1, row: rect.row - 1 },
    grab: { col: pointer.col - (rect.col - 1), row: pointer.row - (rect.row - 1) },
    id,
    kind: 'move',
    origin: rect,
    others: drawn.filter((other) => other !== mine).map((other) => other.rect),
    place: rect,
    valid: true,
  }
}

/**
 * Picks up the grip of the Widget with this id, with the pointer at `pointer`. Nothing where the
 * Layout may not be changed,
 * or there is no such Widget, or it has no place to be drawn, or it is of a type this version
 * does not know, which has no sizes to resize between.
 */
export function pickUpResize(
  editable: Editable,
  id: string,
  pointer: Point,
  grip: Grip = 'se',
  rejectLimits = true,
): ResizeSession | null {
  const { layout, readOnly } = editable
  if (readOnly) return null
  const drawn = drawnRects(layout)
  const mine = drawn.find(({ widget }) => widget.placed.id === id)
  if (mine?.widget.kind !== 'known') return null
  const { rect } = mine
  return {
    definition: mine.widget.definition,
    editable,
    grab: {
      col: grip.includes('w')
        ? pointer.col - (rect.col - 1)
        : grip.includes('e')
          ? pointer.col - (rect.col - 1 + rect.w)
          : 0,
      row: grip.includes('n')
        ? pointer.row - (rect.row - 1)
        : grip.includes('s')
          ? pointer.row - (rect.row - 1 + rect.h)
          : 0,
    },
    grip,
    id,
    kind: 'resize',
    options: mine.widget.options,
    origin: rect,
    others: drawn.filter((other) => other !== mine).map((other) => other.rect),
    place: rect,
    rejectLimits,
    size: { h: rect.h, w: rect.w },
    valid: true,
  }
}

/**
 * The pointer is now at `pointer`.
 *
 * - A move: the Widget follows it (`at`), kept on the Grid, and `place` is the cell it snaps to:
 *   the nearest one, so it lands where it is nearest to being.
 * - A resize: the side under the selected grip follows the pointer and the opposite side stays
 *   put. `size` is
 *   the size under the pointer and `place` the whole cells it snaps to (the nearest). Both are
 *   drawn within the Grid and size limits, and refused if the pointer asks to go beyond them.
 *
 * Over another Widget it is refused (`valid` is false), and `place` still says where it would
 * go, so that the outline can be drawn there in red.
 */
export function move(session: MoveSession, pointer: Point): MoveSession
export function move(session: ResizeSession, pointer: Point): ResizeSession
export function move(session: Session, pointer: Point): Session
export function move(session: Session, pointer: Point): Session {
  return session.kind === 'resize' ? resizeTo(session, pointer) : moveTo(session, pointer)
}

/**
 * The pointer is now at `pointer`, for a Widget that is drawn only in whole cells and goes only
 * where it may be put down (what dragging with the pointer does). `place` is the cell nearest
 * where the pointer has the Widget; where that is taken by another Widget, the Widget does not
 * go there. It slides along the neighbour instead (the column or the row of that cell, with the
 * other kept), or, with no such cell free, stays where it last was. `valid` is therefore always
 * true, and `place` is where a release would drop it. `at` is as `move` has it.
 */
export function follow(session: MoveSession, pointer: Point): MoveSession {
  const wanted = moveTo(session, pointer)
  if (wanted.valid) return wanted
  const free = (place: Rect) => !session.others.some((other) => collides(place, other))
  const away = (place: Rect) =>
    (place.col - wanted.place.col) ** 2 + (place.row - wanted.place.row) ** 2
  const slides = [
    { ...wanted.place, row: session.place.row },
    { ...wanted.place, col: session.place.col },
  ]
    .filter(free)
    .sort((a, b) => away(a) - away(b))
  return { ...wanted, place: slides[0] ?? session.place, valid: true }
}

function moveTo(session: MoveSession, pointer: Point): MoveSession {
  const { h, w } = session.origin
  const at = {
    col: between(pointer.col - session.grab.col, 0, COLS - w),
    row: between(pointer.row - session.grab.row, 0, ROWS - h),
  }
  const place = { col: Math.round(at.col) + 1, h, row: Math.round(at.row) + 1, w }
  return { ...session, at, place, valid: !session.others.some((other) => collides(place, other)) }
}

function resizeTo(session: ResizeSession, pointer: Point): ResizeSession {
  const { definition, grab, grip, options, origin } = session
  const west = grip.includes('w')
  const east = grip.includes('e')
  const north = grip.includes('n')
  const south = grip.includes('s')
  const fixedLeft = origin.col - 1
  const fixedTop = origin.row - 1
  const fixedRight = fixedLeft + origin.w
  const fixedBottom = fixedTop + origin.h
  const room = {
    h: north ? fixedBottom : ROWS - fixedTop,
    w: west ? fixedRight : COLS - fixedLeft,
  }
  const wanted = {
    h: north
      ? fixedBottom - (pointer.row - grab.row)
      : south
        ? pointer.row - grab.row - fixedTop
        : origin.h,
    w: west
      ? fixedRight - (pointer.col - grab.col)
      : east
        ? pointer.col - grab.col - fixedLeft
        : origin.w,
  }
  const { largest } = definition.sizes
  const smallest = smallestSize(definition.sizes, options)
  const clampOnAxis = (value: number, least: number, most: number, space: number) =>
    Math.min(Math.max(value, least), most, space)
  const size = {
    h: north || south ? clampOnAxis(wanted.h, smallest.h, largest.h, room.h) : origin.h,
    w: west || east ? clampOnAxis(wanted.w, smallest.w, largest.w, room.w) : origin.w,
  }
  const snapped = {
    h: north || south ? clampOnAxis(Math.round(wanted.h), smallest.h, largest.h, room.h) : origin.h,
    w: west || east ? clampOnAxis(Math.round(wanted.w), smallest.w, largest.w, room.w) : origin.w,
  }
  const place = {
    col: west ? fixedRight - snapped.w + 1 : origin.col,
    h: snapped.h,
    row: north ? fixedBottom - snapped.h + 1 : origin.row,
    w: snapped.w,
  }
  const requested = {
    col: west ? fixedRight - Math.round(wanted.w) + 1 : origin.col,
    h: north || south ? Math.round(wanted.h) : origin.h,
    row: north ? fixedBottom - Math.round(wanted.h) + 1 : origin.row,
    w: west || east ? Math.round(wanted.w) : origin.w,
  }
  const allowed = session.editable && placeWidget(session.editable, session.id, requested)
  // A Layout may contain a Widget already smaller than its definition allows. The ops keep that
  // stored size until a resize, but also accept a no-op placement at it. If the Grid edge leaves
  // less room than the smallest size, ask the same ops about that smallest position so the
  // pointer preview is refused instead of appearing to accept an impossible resize.
  const smallestPlace = {
    col: west ? fixedRight - smallest.w + 1 : origin.col,
    h: north || south ? smallest.h : origin.h,
    row: north ? fixedBottom - smallest.h + 1 : origin.row,
    w: west || east ? smallest.w : origin.w,
  }
  const smallestFits =
    ((!west && !east) || place.w >= smallest.w) && ((!north && !south) || place.h >= smallest.h)
      ? true
      : session.editable !== undefined &&
        placeWidget(session.editable, session.id, smallestPlace).ok
  return {
    ...session,
    place,
    size,
    valid: session.rejectLimits
      ? allowed?.ok === true && smallestFits
      : !session.others.some((other) => collides(place, other)),
  }
}

/**
 * Puts the Widget down where `session` has it. The next Layout, to save in one write, or null
 * where there is nothing to save: the place is refused, or it is where the Widget was (or the
 * size it had), or the Layout may not be changed. It is checked again against `editable`, which
 * is the Layout as it is now (another tab may have changed it since the pick-up), by
 * `moveWidget` or `resizeWidget`, so what is saved is what that operation allows.
 */
export function drop(session: Session, editable: Editable): Layout | null {
  if (session.kind === 'resize') return dropResize(session, editable)
  const { col, row } = session.place
  if (col === session.origin.col && row === session.origin.row) return null
  const result = moveWidget(editable, session.id, { col, row })
  if (!result.ok || result.layout === editable.layout) return null
  return result.layout
}

/**
 * The size is the one `move` already kept between the Widget's smallest and largest, so
 * `resizeWidget`, which refuses a size outside them and never clamps, is given one it allows
 * and has only the neighbours and the Grid to check.
 */
function dropResize(session: ResizeSession, editable: Editable): Layout | null {
  if (!session.valid) return null
  const { col, h, row, w } = session.place
  if (
    col === session.origin.col &&
    row === session.origin.row &&
    w === session.origin.w &&
    h === session.origin.h
  )
    return null
  const result = placeWidget(editable, session.id, session.place)
  if (!result.ok || result.layout === editable.layout) return null
  return result.layout
}

/**
 * Why a key's step did not go all the way, when it did not:
 *
 * - `edge`: the Grid ends there.
 * - `largest` / `smallest`: the Widget is as big or as small as its definition allows.
 * - `unresizable`: it is of a type this version does not know, which has no sizes to resize between.
 */
export type KeyLimit = 'edge' | 'largest' | 'smallest' | 'unresizable'

/**
 * A Widget picked up from the keyboard, from the pick-up to the put-down. It is a value, as
 * `Session` is: every step gives the next, and none changes the one it was given or the Layout.
 *
 * It is the pointer's machine driven in whole cells: a step is the pointer moving by one cell,
 * handed to `move` as a move or as a resize, so the clamping to the Grid and to the Widget's
 * sizes, and the refusal over a neighbour, are the same code. What differs is that one pick-up
 * can be both, so `place` holds the place and the size together, from `origin`, where the Widget
 * was drawn at the pick-up and goes back to.
 */
export type KeySession = {
  /** The Widget's definition, which its sizes are read from; null for a type not known. */
  readonly definition: AnyWidgetDefinition | null
  readonly id: string
  readonly kind: 'keys'
  /** Why the last step stopped short, or null when it went through (or there was none yet). */
  readonly limit: KeyLimit | null
  readonly options: Record<string, unknown>
  /** Where the Widget was drawn when it was picked up. */
  readonly origin: Rect
  /** Where every other Widget is drawn, which the Widget may not take cells of. */
  readonly others: readonly Rect[]
  /** Where it would land if put down now: whole cells, wholly on the Grid. */
  readonly place: Rect
  /** Whether it may land there. False over another Widget. */
  readonly valid: boolean
}

/** One arrow key's step, in cells: the sign says which way. */
export type Step = { cols: number; rows: number }

/**
 * Picks up the Widget with this id from the keyboard, where it is drawn. Nothing where the Layout
 * may not be changed, or there is no such Widget, or it has no place to be drawn. A Widget of a
 * type this version does not know can be picked up, and moved, but not resized.
 */
export function pickUpKeys({ layout, readOnly }: Editable, id: string): KeySession | null {
  if (readOnly) return null
  const drawn = drawnRects(layout)
  const mine = drawn.find(({ widget }) => widget.placed.id === id)
  if (!mine) return null
  return {
    definition: mine.widget.kind === 'known' ? mine.widget.definition : null,
    id,
    kind: 'keys',
    limit: null,
    options: mine.widget.kind === 'known' ? mine.widget.options : {},
    origin: mine.rect,
    others: drawn.filter((other) => other !== mine).map((other) => other.rect),
    place: mine.rect,
    valid: true,
  }
}

/** Moves it by `step` cells: the pointer carrying the Widget by that much, from where it is. */
export function nudge(session: KeySession, step: Step): KeySession {
  const { place } = session
  const at = { col: place.col - 1, row: place.row - 1 }
  const carried: MoveSession = {
    at,
    grab: { col: 0, row: 0 },
    id: session.id,
    kind: 'move',
    origin: place,
    others: session.others,
    place,
    valid: true,
  }
  const moved = move(carried, { col: at.col + step.cols, row: at.row + step.rows })
  const stayed = moved.place.col === place.col && moved.place.row === place.row
  return { ...session, limit: stayed ? 'edge' : null, place: moved.place, valid: moved.valid }
}

/**
 * Makes it `step` cells bigger (smaller where the step is negative), from its top left corner:
 * the pointer pulling the south-east grip by that much. Kept between its smallest and largest and
 * on the Grid, and `limit` says which stopped it when it did not go all the way.
 */
export function stretch(session: KeySession, step: Step): KeySession {
  const { definition, place } = session
  if (!definition) return { ...session, limit: 'unresizable' }
  const pulled: ResizeSession = {
    definition,
    grab: { col: 0, row: 0 },
    grip: 'se',
    id: session.id,
    kind: 'resize',
    options: session.options ?? {},
    origin: place,
    others: session.others,
    place,
    rejectLimits: false,
    size: { h: place.h, w: place.w },
    valid: true,
  }
  const resized = move(pulled, {
    col: place.col - 1 + place.w + step.cols,
    row: place.row - 1 + place.h + step.rows,
  })
  const { largest } = definition.sizes
  const smallest = smallestSize(definition.sizes, pulled.options)
  const wanted = { h: place.h + step.rows, w: place.w + step.cols }
  const same = resized.place.w === place.w && resized.place.h === place.h
  const limit: KeyLimit | null = !same
    ? null
    : wanted.w > largest.w || wanted.h > largest.h
      ? 'largest'
      : wanted.w < smallest.w || wanted.h < smallest.h
        ? 'smallest'
        : 'edge'
  return { ...session, limit, place: resized.place, valid: resized.valid }
}

/**
 * Puts the Widget down where `session` has it. The next Layout, to save in one write, or null
 * where there is nothing to save: the place is refused, or it is where the Widget was at the
 * size it had, or the Layout may not be changed. As for the pointer it is checked again against
 * `editable`, the Layout as it is now, by `placeWidget`.
 */
export function dropKeys(session: KeySession, editable: Editable): Layout | null {
  if (!session.valid) return null
  const { origin, place } = session
  if (
    place.col === origin.col &&
    place.row === origin.row &&
    place.w === origin.w &&
    place.h === origin.h
  ) {
    return null
  }
  const result = placeWidget(editable, session.id, place)
  if (!result.ok || result.layout === editable.layout) return null
  return result.layout
}
