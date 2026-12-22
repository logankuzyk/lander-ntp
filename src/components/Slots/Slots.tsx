import { useLayoutEffect, useRef } from 'preact/hooks'

import { READ_ONLY_UPDATE_NOTE } from '@/components/EditMode/copy'
import { useEditMode } from '@/components/EditMode/useEditMode'
import { arrange, type ArrangeInput } from '@/layout/arrange'
import { type Layout, SLOTS } from '@/layout/slots'
import { drawable } from '@/layout/slots/readingOrder'
import type { PageValues } from '@/widgetSystem/definition'
import { unknownWidgetName } from '@/widgetSystem/name'
import { Box, WidgetBox } from '@/widgetSystem/WidgetBox'
import { WidgetState } from '@/widgetSystem/WidgetState'

import { naturalSize } from './naturalSize'

type SlotsProps = {
  layout: Layout
  /** Told the stacks as they were last measured, which is what says whether a Slot has room. */
  onMeasure?: (input: ArrangeInput) => void
  page: PageValues
}

const EDITING =
  'Editing widgets. Tab moves between widgets. O opens options. Delete removes a widget.'

/**
 * The user's Widgets, stacked in nine Slots above the Bottom bar. Each is measured at its natural
 * size and put where `arrange` says, scaled by a transform, which changes neither its natural size
 * nor what is measured next. A page too small for its Widgets at the smallest scale scrolls.
 *
 * They are in the document in reading order, whatever order their stacks are stored in, so Tab and
 * a screen reader go over them as the eye does.
 */
export function Slots({ layout, onMeasure, page }: SlotsProps) {
  const { canChange, editing } = useEditMode()
  const viewport = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const stacks = SLOTS.map((slot) => ({
    slot,
    widgets: drawable(layout).filter(({ placed }) => placed.slot === slot),
  }))

  // Before the paint, so that nothing is seen out of place.
  useLayoutEffect(() => {
    const root = viewport.current
    const canvas = content.current
    if (!root || !canvas) return
    const items = new Map(
      [...canvas.querySelectorAll<HTMLElement>('[data-slot-item]')].map((item) => [
        item.dataset.slotItem,
        item,
      ]),
    )

    const measure = () => {
      const input: ArrangeInput = {
        page: {
          height: root.clientHeight || window.innerHeight - 56,
          middle: window.innerHeight / 2,
          width: root.clientWidth || window.innerWidth,
        },
        stacks: Object.fromEntries(
          stacks.map(({ slot, widgets }) => [
            slot,
            widgets.map(({ placed }) => {
              const box = items.get(placed.id)?.firstElementChild as HTMLElement | null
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
      const arranged = arrange(input)
      canvas.style.width = `${arranged.content.width}px`
      canvas.style.height = `${arranged.content.height}px`
      for (const { slot, widgets } of stacks) {
        widgets.forEach(({ placed }, index) => {
          const item = items.get(placed.id)
          const drawn = arranged.stacks[slot].items[index]
          if (!item || !drawn) return
          item.style.transform = `translate(${drawn.box.x}px, ${drawn.box.y}px) scale(${drawn.scale})`
        })
      }
      canvas.style.visibility = 'visible'
      onMeasure?.(input)
    }

    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    for (const { firstElementChild: box } of items.values()) if (box) observer.observe(box)
    return () => observer.disconnect()
    // `stacks` is worked out from the Layout.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, onMeasure])

  return (
    <>
      <div class={editing ? 'slots slots--editing' : 'slots'} ref={viewport}>
        <div class="slots__content" ref={content}>
          {stacks.flatMap(({ slot, widgets }) =>
            // A bottom Slot's first Widget is on the bottom edge.
            (slot.startsWith('bottom-') ? widgets.toReversed() : widgets).map((widget) => {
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
            }),
          )}
        </div>
      </div>
      <p aria-live="polite" class="visually-hidden">
        {editing ? (canChange ? EDITING : `${EDITING} ${READ_ONLY_UPDATE_NOTE}`) : ''}
      </p>
    </>
  )
}
