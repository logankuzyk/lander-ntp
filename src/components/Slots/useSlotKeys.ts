import type { TargetedFocusEvent } from 'preact'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'

import { useEditMode } from '@/components/EditMode/useEditMode'
import { type Layout, move, SLOTS } from '@/layout/slots'
import { useOptionsPopover } from '@/widgetSystem/useOptionsPopover'

import {
  couldNotPutDown,
  moved,
  nowhere,
  pickedUp,
  putBack,
  putDown,
  type SpokenPlace,
} from './keyAnnouncements'
import { type CanTake, fromTop, othersIn, type Place, placeOf, type Step, stepFrom } from './place'
import type { Drag } from './useSlotDrag'

const STEPS: Record<string, Step | undefined> = {
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
}

const hasShortcutModifier = (event: KeyboardEvent) => event.altKey || event.ctrlKey || event.metaKey

/** A Widget picked up from the keyboard. */
type Held = {
  from: Place
  id: string
  name: string
  /** The Layout putting it down now would save. */
  next: Layout
  place: Place
}

type Options = {
  commit?: (next: Layout) => void
  layout: Layout
  /** Brings a Widget into sight where `layout` has it, on a page that scrolls. */
  reveal: (layout: Layout, id: string) => void
  /** Which Slots have room for the Widget at a place. */
  roomFor: (layout: Layout, from: Place) => CanTake
  /** Draws the page as `layout` has it. `isAhead` says it is not what is stored. */
  show: (layout: Layout, lifted: string | null, isAhead?: boolean) => void
}

/** The frame of a Widget, which is what is picked up; a key on a button in it is the button's. */
const frameOf = (target: EventTarget | null) =>
  target instanceof HTMLElement && target.classList.contains('widget-box') ? target : null

/**
 * Moving a Widget between Slots from the keyboard. The page is drawn as it would be if the Widget
 * were put down now, as it is under a drag.
 *
 * - Enter or Space on a Widget's frame picks it up. Up and Down go over every place in the column,
 *   Left and Right to the next one, and a Slot with no room is passed over (see `stepFrom`). Enter
 *   or Space puts it down, with one save if it is somewhere else, and Escape puts it back.
 * - Focus going anywhere else puts it back, and so do a press of the pointer, edit mode ending and
 *   the Widget going from the Layout.
 * - While it is up its keys are heard first and go no further, so that Escape does not also leave
 *   edit mode and no page shortcut acts behind it. Tab and the browser's own shortcuts are let be.
 */
export function useSlotKeys({ commit, layout, reveal, roomFor, show }: Options) {
  const { canChange, editing } = useEditMode()
  const popover = useOptionsPopover()
  const movable = commit !== undefined && editing && canChange
  const [target, setTarget] = useState<Drag | null>(null)
  const [announcement, setAnnouncement] = useState('')

  const current = useRef<Held | null>(null)
  const latest = useRef(layout)
  latest.current = layout

  const spoken = (held: Held, place: Place): SpokenPlace => ({
    slot: place.slot,
    ...fromTop(latest.current, held.id, place),
  })

  const letGo = useCallback(
    (at: Layout) => {
      current.current = null
      setTarget(null)
      show(at, null)
    },
    [show],
  )

  /** Puts the Widget back where it was picked up. With `tell`, says so. */
  const cancel = useCallback(
    (tell: boolean) => {
      const held = current.current
      if (!held) return
      letGo(latest.current)
      // The page may have scrolled along with it. Not when focus has gone to something else.
      if (frameOf(document.activeElement)?.dataset.widgetId === held.id) {
        reveal(latest.current, held.id)
      }
      if (tell) setAnnouncement(putBack(held.name, spoken(held, held.from)))
    },
    [letGo, reveal],
  )

  // Edit mode ending, or the Layout becoming unchangeable, puts a Widget in the air back.
  useEffect(() => {
    if (!movable) cancel(false)
  }, [movable, cancel])
  // Anything said belongs to the edit mode it was said in.
  useEffect(() => {
    if (!editing) setAnnouncement('')
  }, [editing])
  // The Layout changed under a Widget in the air (another tab or device saved it). If the Widget is
  // gone there is nothing to put down; otherwise it stays at the place it has got to, in what the
  // Layout is now.
  useEffect(() => {
    const held = current.current
    if (!held) return
    const from = placeOf(layout, held.id)
    if (!from) {
      cancel(false)
      return
    }
    const { index, slot } = held.place
    const place = { index: Math.min(index, othersIn(layout, held.id, slot)), slot }
    const now = move({ layout }, held.id, place.slot, place.index, () => true)
    Object.assign(held, { from, next: now.ok ? now.layout : layout, place })
    show(held.next, null, true)
  }, [layout, cancel, show])

  const pickUp = (event: KeyboardEvent) => {
    const frame = frameOf(event.target)
    const id = frame?.dataset.widgetId
    if (!movable || !frame || !id || event.repeat || event.shiftKey) return
    if (event.key !== 'Enter' && event.key !== ' ') return
    const from = placeOf(latest.current, id)
    if (!from) return
    event.preventDefault()
    event.stopPropagation()
    // Its options are for a Widget that is in its place, not one in the air.
    popover.close()
    const held = {
      from,
      id,
      name: frame.getAttribute('aria-label') ?? 'Widget',
      next: latest.current,
      place: from,
    }
    current.current = held
    const takes = roomFor(latest.current, from)
    setTarget({ full: SLOTS.filter((slot) => !takes(slot)), id, target: from.slot })
    show(held.next, null, true)
    setAnnouncement(pickedUp(held.name, spoken(held, from)))
  }

  const stepTo = (held: Held, step: Step) => {
    const takes = roomFor(latest.current, held.from)
    const place = stepFrom(latest.current, held.id, held.place, step, takes)
    const result =
      place && move({ layout: latest.current }, held.id, place.slot, place.index, () => true)
    if (!place || !result?.ok) {
      setAnnouncement(nowhere(spoken(held, held.place)))
      return
    }
    held.place = place
    held.next = result.layout
    show(held.next, null, true)
    setTarget((was) => was && { ...was, target: place.slot })
    setAnnouncement(moved(spoken(held, place)))
    reveal(held.next, held.id)
  }

  const putDownNow = (held: Held) => {
    // Worked out again, in case the Layout has changed since the last step.
    const now = move({ layout: latest.current }, held.id, held.place.slot, held.place.index, () =>
      roomFor(latest.current, held.from)(held.place.slot, held.place.index),
    )
    letGo(now.ok ? now.layout : latest.current)
    if (!now.ok) {
      setAnnouncement(couldNotPutDown(held.name))
      return
    }
    const isBack = now.layout === latest.current
    setAnnouncement(putDown(held.name, spoken(held, held.place), isBack))
    if (!isBack) commit?.(now.layout)
  }

  const onKeyDownCapture = (event: KeyboardEvent) => {
    const held = current.current
    if (hasShortcutModifier(event) || event.isComposing) return
    if (!held) {
      pickUp(event)
      return
    }
    const step = STEPS[event.key]
    const isOurs =
      step !== undefined ||
      ['Backspace', 'Delete', 'Enter', 'Escape'].includes(event.key) ||
      event.key.length === 1
    if (!isOurs) return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Escape') cancel(true)
    else if (step) stepTo(held, step)
    else if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) putDownNow(held)
  }

  // Focus going anywhere else (Tab, a click on something) puts the Widget back.
  const onFocusOut = (event: TargetedFocusEvent<HTMLElement>) => {
    const held = current.current
    if (!held || frameOf(event.target)?.dataset.widgetId !== held.id) return
    // A browser sends focusout as it takes a focused box out of the page, and that is a Widget
    // gone (another tab removed it): there is nothing to say was put back.
    cancel(placeOf(latest.current, held.id) !== null)
  }

  // A press of the pointer would start a drag with the Widget still up, and a frame that already
  // has focus does not lose it to one, so nothing else would put it back.
  const onPointerDownCapture = () => cancel(true)

  return {
    announcement,
    handlers: { onFocusOut, onKeyDownCapture, onPointerDownCapture },
    target,
  }
}
