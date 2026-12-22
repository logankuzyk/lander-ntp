import { useCallback, useLayoutEffect, useMemo, useRef } from 'preact/hooks'

import { READ_ONLY_UPDATE_NOTE } from '@/components/EditMode/copy'
import { useEditMode } from '@/components/EditMode/useEditMode'
import { arrange, type ArrangeInput, PAGE_MARGIN } from '@/layout/arrange'
import { type Layout, type Slot, SLOTS } from '@/layout/slots'
import { drawable } from '@/layout/slots/readingOrder'
import type { PageValues } from '@/widgetSystem/definition'
import { unknownWidgetName } from '@/widgetSystem/name'
import { Box, WidgetBox } from '@/widgetSystem/WidgetBox'
import { WidgetState } from '@/widgetSystem/WidgetState'

import { naturalSize } from './naturalSize'
import { placeOf } from './place'
import { useSlotDrag } from './useSlotDrag'
import { useSlotKeys } from './useSlotKeys'

type SlotsProps = {
  /** Saves the Layout after a drag. Without it a Widget cannot be moved. */
  commit?: (next: Layout) => void
  layout: Layout
  /** Told the stacks as they were last measured, which is what says whether a Slot has room. */
  onMeasure?: (input: ArrangeInput) => void
  page: PageValues
}

const EDITING =
  'Editing widgets. Tab moves between widgets. Enter picks one up; arrow keys move it, Enter puts it down, Escape puts it back. O opens options. Delete removes a widget.'
const EDITING_READ_ONLY = `Editing widgets. Tab moves between widgets. O opens options. ${READ_ONLY_UPDATE_NOTE}`

const stackOf = (layout: Layout, slot: Slot) =>
  drawable(layout).filter(({ placed }) => placed.slot === slot)

/**
 * The user's Widgets, stacked in nine Slots above the Bottom bar. Each is measured at its natural
 * size and put where `arrange` says, scaled by a transform, which changes neither its natural size
 * nor what is measured next. A page too small for its Widgets at the smallest scale scrolls.
 *
 * They are in the document in reading order, whatever order their stacks are stored in, so Tab and
 * a screen reader go over them as the eye does.
 */
export function Slots({ commit, layout, onMeasure, page }: SlotsProps) {
  const { canChange, editing } = useEditMode()
  const viewport = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  /** Each Widget's element, by id. Whatever is drawn, its natural size is asked of it. */
  const items = useRef(new Map<string, HTMLElement>())
  /**
   * What is on the page: the Layout, or where a move under way would leave it (`isAhead`), and the
   * Widget under the pointer, which is not drawn in its place.
   */
  const shown = useRef({ isAhead: false, layout, lifted: null as string | null })

  const inputOf = useCallback((of: Layout): ArrangeInput => {
    const root = viewport.current
    return {
      page: {
        height: root?.clientHeight || window.innerHeight - 56,
        middle: window.innerHeight / 2,
        width: root?.clientWidth || window.innerWidth,
      },
      stacks: Object.fromEntries(
        SLOTS.map((slot) => [
          slot,
          stackOf(of, slot).map(({ placed }) => {
            const box = items.current.get(placed.id)?.firstElementChild as HTMLElement | null
            const guess = naturalSize(placed)
            return {
              height: box?.offsetHeight || guess.height,
              quickDial: placed.type === 'quick-dial',
              width: box?.offsetWidth || guess.width,
            }
          }),
        ]),
      ),
    }
  }, [])
  const arrangementOf = useCallback((of: Layout) => arrange(inputOf(of)), [inputOf])

  const show = useCallback(
    (next: Layout, lifted: string | null, isAhead = lifted !== null) => {
      shown.current = { isAhead, layout: next, lifted }
      const canvas = content.current
      if (!canvas) return
      const { page } = inputOf(next)
      const { content: size, stacks } = arrangementOf(next)
      // Only then: a Widget dragged past the edge of the page must not make it scroll.
      viewport.current!.dataset.scrolls = String(
        size.height > page.height || size.width > page.width,
      )
      canvas.style.width = `${size.width}px`
      canvas.style.height = `${size.height}px`
      for (const slot of SLOTS) {
        stackOf(next, slot).forEach(({ placed }, index) => {
          const item = items.current.get(placed.id)
          const drawn = stacks[slot].items[index]
          if (!item || !drawn || placed.id === lifted) return
          item.style.transform = `translate(${drawn.box.x}px, ${drawn.box.y}px) scale(${drawn.scale})`
        })
      }
      canvas.style.visibility = 'visible'
    },
    [arrangementOf, inputOf],
  )

  /** Scrolls a page that scrolls to where a Widget is in `next`, if that is out of sight. */
  const reveal = useCallback(
    (next: Layout, id: string) => {
      const root = viewport.current
      const place = placeOf(next, id)
      if (!root || !place) return
      const { height, width, x, y } = arrangementOf(next).stacks[place.slot].items[place.index]!.box
      const bottom = y + height + PAGE_MARGIN.y - root.clientHeight
      const right = x + width + PAGE_MARGIN.x - root.clientWidth
      root.scrollTop = Math.min(y - PAGE_MARGIN.y, Math.max(root.scrollTop, bottom))
      root.scrollLeft = Math.min(x - PAGE_MARGIN.x, Math.max(root.scrollLeft, right))
    },
    [arrangementOf],
  )

  // A Widget that moves in the reading order moves in the document, and a browser takes focus off
  // what is moved there. It is given back once it is in its new place (see the effect below).
  const refocus = useRef<HTMLElement | null>(null)
  const save = useMemo(
    () =>
      commit &&
      ((next: Layout) => {
        const focused = document.activeElement
        refocus.current =
          focused instanceof HTMLElement && content.current?.contains(focused) ? focused : null
        commit(next)
      }),
    [commit],
  )

  const { drag, handlers, movable } = useSlotDrag({
    arrangementOf,
    commit: save,
    content,
    inputOf,
    layout,
    show,
    viewport,
  })

  const keys = useSlotKeys({ commit: save, inputOf, layout, reveal, show })
  const moving = drag ?? keys.target

  // Before the paint, so that nothing is seen out of place.
  useLayoutEffect(() => {
    const root = viewport.current
    const canvas = content.current
    if (!root || !canvas) return
    items.current = new Map(
      [...canvas.querySelectorAll<HTMLElement>('[data-slot-item]')].map((item) => [
        item.dataset.slotItem ?? '',
        item,
      ]),
    )
    const measure = () => {
      const { isAhead, layout: ahead, lifted } = shown.current
      show(isAhead ? ahead : layout, lifted, isAhead)
      onMeasure?.(inputOf(layout))
    }

    measure()
    if (document.activeElement === document.body) refocus.current?.focus({ preventScroll: true })
    refocus.current = null
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    for (const { firstElementChild: box } of items.current.values()) if (box) observer.observe(box)
    return () => observer.disconnect()
  }, [inputOf, layout, onMeasure, show])

  return (
    <>
      <div
        class={[
          'slots',
          editing && 'slots--editing',
          movable && 'slots--movable',
          moving && 'slots--moving',
        ]
          .filter(Boolean)
          .join(' ')}
        ref={viewport}
        {...handlers}
        {...keys.handlers}
      >
        <div class="slots__content" ref={content}>
          {moving && (
            <div aria-hidden="true" class="slots__areas">
              {SLOTS.map((slot) => (
                <div
                  class="slots__area"
                  data-full={moving.full.includes(slot)}
                  data-target={moving.target === slot}
                  key={slot}
                />
              ))}
            </div>
          )}
          {SLOTS.flatMap((slot) => {
            const stack = stackOf(layout, slot)
            // A bottom Slot's first Widget is on the bottom edge.
            return (slot.startsWith('bottom-') ? stack.reverse() : stack).map((widget) => {
              const { placed } = widget
              return (
                <div class="slots__item" data-slot-item={placed.id} key={placed.id}>
                  {widget.kind === 'known' ? (
                    <WidgetBox
                      definition={widget.definition}
                      id={placed.id}
                      options={placed.options}
                      page={page}
                      size={placed.size}
                      slot={slot}
                    />
                  ) : (
                    <Box
                      label={null}
                      name={unknownWidgetName(layout, placed.id)}
                      placedId={placed.id}
                      slot={slot}
                      widget={placed.type}
                    >
                      <WidgetState
                        messages={{ failed: 'Needs a newer version of Lander' }}
                        name="Unknown widget"
                        state="failed"
                        unknown
                      />
                    </Box>
                  )}
                </div>
              )
            })
          })}
        </div>
      </div>
      <p aria-live="polite" class="visually-hidden">
        {editing ? keys.announcement || (canChange ? EDITING : EDITING_READ_ONLY) : ''}
      </p>
    </>
  )
}
