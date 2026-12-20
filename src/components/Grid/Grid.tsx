import type { JSX } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'

import { READ_ONLY_UPDATE_NOTE } from '@/components/EditMode/copy'
import { useEditMode } from '@/components/EditMode/useEditMode'
import { useGridKeys } from '@/components/EditMode/useGridKeys'
import { useGridMove } from '@/components/EditMode/useGridMove'
import { COLS, drawnRects, type DrawnWidget, ROWS } from '@/layout/geometry'
import type { Layout } from '@/layout/types'
import type { PageValues } from '@/widgetSystem/definition'
import { unknownWidgetName } from '@/widgetSystem/name'
import { Box, type HeldState, WidgetBox } from '@/widgetSystem/WidgetBox'
import { WidgetState } from '@/widgetSystem/WidgetState'

type GridProps = {
  /**
   * Saves the whole Layout (`useLayout`'s `commit`), once for each Widget put down in a new place.
   * The Grid is only drawn once the stored Layout has arrived, which is what `commit` waits for.
   * Without it the Widgets cannot be dragged (a story or a test drawing the Grid alone).
   */
  commit?: (next: Layout) => void
  layout: Layout
  page: PageValues
}

/** Row by row from the top, then left to right, then by id: the order the boxes are in. */
const inReadingOrder = (a: DrawnWidget, b: DrawnWidget) =>
  a.rect.row - b.rect.row ||
  a.rect.col - b.rect.col ||
  (a.widget.placed.id < b.widget.placed.id ? -1 : a.widget.placed.id > b.widget.placed.id ? 1 : 0)

/** Said when edit mode starts, to people who cannot see the frames. */
const EDITING_HELP =
  'Editing widgets. Tab moves between widgets. Enter picks one up; the arrow keys move it, Shift with the arrows resizes it, Enter puts it down, Escape puts it back.'

/** What a Widget this version does not know says in its box, in the shared error state's panel. */
const UNKNOWN_NAME = 'Unknown widget'
const UNKNOWN_MESSAGE = 'Needs a newer version of Lander'

/** Where the lines between cells are, from 0 to 100 percent of the Grid: one more than cells. */
const lines = (cells: number) =>
  Array.from({ length: cells + 1 }, (_, line) => `${Number(((line / cells) * 100).toFixed(4))}%`)

/**
 * A dot at every cell corner, outermost ones on the Grid's edges: 13 by 9 of them. Drawn here
 * from the geometry, so they are the cells whatever the window is. Decoration only.
 */
function Dots() {
  const rows = lines(ROWS)
  return (
    <svg aria-hidden="true" class="grid__dots" focusable="false">
      {lines(COLS).map((cx) =>
        rows.map((cy) => <circle cx={cx} cy={cy} key={`${cx} ${cy}`} r="1.5" />),
      )}
    </svg>
  )
}

/**
 * The Grid (see CONTEXT.md): 12 columns by 8 rows over the page, outside the Bottom bar, with
 * each of the Layout's Widgets in a box at the cells `drawnRects` gives it. That is where a
 * Widget is drawn, which is not always where it is stored: one off the Grid or on another is
 * drawn in the nearest free place, and one with no free place is not drawn.
 *
 * The boxes come in reading order, whatever order the Layout is stored in, so that Tab will go
 * the way the eye does. Each is keyed by its Widget's id, so a Widget keeps its element, and
 * with it any state, when the others around it change. Draws only: it saves nothing.
 *
 * In edit mode the dots show over the Grid and each box is a frame (see Box). A polite live
 * region says so; it is on the page from the start, empty, so that what it says is announced.
 *
 * Also in edit mode, a Widget can be dragged to another place and resized from any of its eight
 * grips (see `useGridMove`): the Grid hears the pointer for all its boxes, so a box has nothing of
 * it in it. A dragged Widget is drawn in the cell it would be put down in, which is as far as it
 * may go; the cells a resize would have are outlined. The Layout is saved once, with `commit`,
 * when it is put down. A focused frame can
 * also be picked up with Enter or Space, moved with the arrow keys and resized with Shift and
 * them, and put down with Enter or back with Escape (see `useGridKeys`): the same machine, the
 * same outline, the same one save. Nothing else here saves anything.
 */
export function Grid({ commit, layout, page }: GridProps) {
  const { canChange, editing } = useEditMode()
  const grid = useRef<HTMLDivElement>(null)
  const pointer = useGridMove({ commit, grid, layout })
  const keys = useGridKeys({ commit, grid, layout })
  const [selected, setSelected] = useState<string | null>(null)
  const [nearGrip, setNearGrip] = useState<string | null>(null)
  useEffect(() => {
    if (!editing) setSelected(null)
  }, [editing])
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.key !== 'Escape' ||
        !selected ||
        grid.current?.contains(event.target as Node)
      )
        return
      if (
        event.target instanceof Element &&
        event.target.closest('.popover, dialog, [role="dialog"], [role="menu"], .settings-panel')
      )
        return
      if (document.querySelector('[data-popover-toggle][aria-expanded="true"]')) return
      event.preventDefault()
      event.stopPropagation()
      setSelected(null)
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [selected])
  // One Widget is in the air at a time, by a pointer or by keys: whichever has an outline.
  const ghost = pointer.ghost ?? keys.ghost
  const { held } = keys
  return (
    <>
      <div
        class={`grid${editing ? ' grid--editing' : ''}${pointer.movable ? ' grid--movable' : ''}`}
        ref={grid}
        // The styles lay the cells out from these, so the Grid's size is geometry.ts's alone.
        style={{ '--cols': String(COLS), '--rows': String(ROWS) } as JSX.CSSProperties}
        {...pointer.handlers}
        {...keys.handlers}
        onClickCapture={(event) => {
          const box = (event.target as Element).closest<HTMLElement>('.widget-box')
          if (box?.dataset.widgetId) setSelected(box.dataset.widgetId)
        }}
        onKeyDownCapture={(event) => {
          keys.handlers.onKeyDownCapture(event)
          if (event.defaultPrevented) return
          if (
            event.target instanceof Element &&
            (event.target.closest(
              '.popover, dialog, [role="dialog"], [role="menu"], .settings-panel',
            ) ||
              event.target.closest('[data-popover-toggle][aria-expanded="true"]'))
          )
            return
          if (document.querySelector('[data-popover-toggle][aria-expanded="true"]')) return
          if (event.key === 'Escape' && selected) {
            event.preventDefault()
            event.stopPropagation()
            setSelected(null)
          }
        }}
        onPointerDownCapture={(event) => {
          keys.handlers.onPointerDownCapture()
          const box = (event.target as Element).closest<HTMLElement>('.widget-box')
          if (box?.dataset.widgetId) setSelected(box.dataset.widgetId)
          else if (event.target === event.currentTarget) setSelected(null)
        }}
        onPointerLeave={() => setNearGrip(null)}
        onPointerMoveCapture={(event) => {
          // Browsers always identify a pointer; a few DOM test implementations leave it empty.
          if ((event.pointerType && event.pointerType !== 'mouse') || (event.buttons ?? 0) !== 0) {
            setNearGrip(null)
            return
          }
          const grips = grid.current?.querySelectorAll<HTMLElement>('.widget-box__grip') ?? []
          let closest: { distance: number; key: string } | null = null
          for (const grip of grips) {
            const rect = grip.getBoundingClientRect()
            const distance = Math.hypot(
              event.clientX - (rect.left + rect.width / 2),
              event.clientY - (rect.top + rect.height / 2),
            )
            if (distance <= 24 && (!closest || distance < closest.distance)) {
              const id = grip.closest<HTMLElement>('.widget-box')?.dataset.widgetId
              if (id && grip.dataset.grip) closest = { distance, key: `${id}:${grip.dataset.grip}` }
            }
          }
          setNearGrip((was) => (was === closest?.key ? was : (closest?.key ?? null)))
        }}
      >
        {editing && <Dots />}
        {ghost && (
          <div
            aria-hidden="true"
            class="grid__ghost"
            data-valid={String(ghost.valid)}
            style={{
              gridColumn: `${ghost.place.col} / span ${ghost.place.w}`,
              gridRow: `${ghost.place.row} / span ${ghost.place.h}`,
            }}
          />
        )}
        {drawnRects(layout)
          .sort(inReadingOrder)
          .map(({ rect: stored, widget }) => {
            // A Widget picked up from the keyboard is drawn at the place it would land, so that
            // it lays itself out at the size it will be.
            const up = held?.id === widget.placed.id ? held : null
            const rect = up ? up.place : stored
            const state: HeldState | undefined = up ? (up.valid ? 'allowed' : 'refused') : undefined
            return widget.kind === 'known' ? (
              <WidgetBox
                definition={widget.definition}
                held={state}
                id={widget.placed.id}
                key={widget.placed.id}
                nearGrip={nearGrip}
                onFocus={() => setSelected(widget.placed.id)}
                options={widget.placed.options}
                page={page}
                rect={rect}
                selected={selected === widget.placed.id}
              />
            ) : (
              <Box
                held={state}
                key={widget.placed.id}
                // Its panel says what it is, so no second name is drawn in edit mode.
                label={null}
                name={unknownWidgetName(layout, widget.placed.id)}
                nearGrip={nearGrip}
                onFocus={() => setSelected(widget.placed.id)}
                placedId={widget.placed.id}
                rect={rect}
                selected={selected === widget.placed.id}
                widget={widget.placed.type}
              >
                <WidgetState
                  messages={{ failed: UNKNOWN_MESSAGE }}
                  name={UNKNOWN_NAME}
                  state="failed"
                  unknown
                />
              </Box>
            )
          })}
      </div>
      {/*
        Not role="status": the Notice has that one, and a page has the one live region of it. It
        says the help when editing starts, and what a Widget picked up from the keyboard is doing
        after that (see useGridKeys), so a screen reader reads each as it changes.
      */}
      <p aria-live="polite" class="visually-hidden">
        {keys.announcement ||
          (editing ? (canChange ? EDITING_HELP : `${EDITING_HELP} ${READ_ONLY_UPDATE_NOTE}`) : '')}
      </p>
    </>
  )
}
