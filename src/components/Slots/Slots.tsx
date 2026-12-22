import { useCallback, useLayoutEffect, useRef } from 'preact/hooks'

import { READ_ONLY_UPDATE_NOTE } from '@/components/EditMode/copy'
import { useEditMode } from '@/components/EditMode/useEditMode'
import { arrange, type ArrangeInput } from '@/layout/arrange'
import { type Layout, type Slot, SLOTS } from '@/layout/slots'
import { drawable } from '@/layout/slots/readingOrder'
import type { PageValues } from '@/widgetSystem/definition'
import { unknownWidgetName } from '@/widgetSystem/name'
import { Box, WidgetBox } from '@/widgetSystem/WidgetBox'
import { WidgetState } from '@/widgetSystem/WidgetState'

import { naturalSize } from './naturalSize'
import { useSlotDrag } from './useSlotDrag'

type SlotsProps = {
  /** Saves the Layout after a drag. Without it a Widget cannot be moved. */
  commit?: (next: Layout) => void
  layout: Layout
  /** Told the stacks as they were last measured, which is what says whether a Slot has room. */
  onMeasure?: (input: ArrangeInput) => void
  page: PageValues
}

const EDITING =
  'Editing widgets. Tab moves between widgets. O opens options. Delete removes a widget.'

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
  /** What is on the page: the Layout, or where a drag would leave it, and the Widget in the air. */
  const shown = useRef<{ layout: Layout; lifted: string | null }>({ layout, lifted: null })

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
    (next: Layout, lifted: string | null) => {
      shown.current = { layout: next, lifted }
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
    [arrangementOf],
  )

  const { drag, handlers, movable } = useSlotDrag({
    arrangementOf,
    commit,
    content,
    inputOf,
    layout,
    show,
    viewport,
  })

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
      show(shown.current.lifted === null ? layout : shown.current.layout, shown.current.lifted)
      onMeasure?.(inputOf(layout))
    }

    measure()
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
          drag && 'slots--dragging',
        ]
          .filter(Boolean)
          .join(' ')}
        ref={viewport}
        {...handlers}
      >
        <div class="slots__content" ref={content}>
          {drag && (
            <div aria-hidden="true" class="slots__areas">
              {SLOTS.map((slot) => (
                <div
                  class="slots__area"
                  data-full={drag.full.includes(slot)}
                  data-target={drag.target === slot}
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
        {editing ? (canChange ? EDITING : `${EDITING} ${READ_ONLY_UPDATE_NOTE}`) : ''}
      </p>
    </>
  )
}
