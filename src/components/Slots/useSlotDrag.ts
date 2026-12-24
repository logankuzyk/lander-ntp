import type { RefObject, TargetedPointerEvent } from 'preact'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'

import { useEditMode } from '@/components/EditMode/useEditMode'
import type { Arrangement } from '@/layout/arrange'
import { type Layout, move, type Slot, SLOTS } from '@/layout/slots'

import { indexAt, slotAt } from './aim'
import { type CanTake, nearestWithRoom, othersIn, type Place, placeOf } from './place'

/** How far the pointer goes, in pixels, before a press is a drag: less is a click that wobbled. */
const MOUSE_DISTANCE = 4
/** A finger moves more than a mouse does while it only means to press. */
const TOUCH_DISTANCE = 10
/** The most a press on a Widget moves, and the longest it lasts, to press what it is on. */
const CLICK_DISTANCE = 2
const CLICK_MS = 500
/** How long a release is waited for once the pointer looks to have let go, before it was missed. */
const MISSED_MS = 100
/** How near the top or bottom of a page that scrolls the pointer has it scroll along, in pixels. */
const SCROLL_EDGE = 56
/** The most it scrolls in a frame, at the very edge. */
const SCROLL_STEP = 14
/** How long a Widget let go takes to glide to its place. */
const LANDING_MS = 160

/** A press on one of these is theirs. Anywhere else on a Widget takes hold of it, links included. */
const OWN_PRESS = '.widget-box__options, .widget-box__remove'

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

/** What the page draws for a drag: the nine areas, the one aimed at, and the ones with no room. */
export type Drag = { full: readonly Slot[]; id: string; target: Slot | null }

/** A pointer press on a Widget, from its press to its release. */
type Press = {
  /** When the press began, and the furthest the pointer has been from there before a drag. */
  began: number
  /** Set when the drag was called off (Escape, a cancelled pointer): the rest of it is ignored. */
  cancelled: boolean
  far: number
  from: Place
  /** How far across and down the Widget the pointer holds it, each from 0 to 1. */
  grip: { x: number; y: number }
  id: string
  /** The Widget's own element, which is moved by its transform. */
  item: HTMLElement
  /** The Layout a release now would save: as it was, unless the pointer is over a Slot with room. */
  next: Layout
  pointerId: number
  pointerType: string
  scale: number
  started: boolean
  /** Where the press began, then where the pointer is, in the window. */
  x: number
  y: number
}

type Options = {
  arrangementOf: (layout: Layout) => Arrangement
  /** Saves the Layout. Without it nothing can be dragged: there is nowhere to put the result. */
  commit?: (next: Layout) => void
  content: RefObject<HTMLElement | null>
  layout: Layout
  /** Which Slots have room for the Widget at a place. */
  roomFor: (layout: Layout, from: Place) => CanTake
  /** Draws the page as `layout` has it, leaving the Widget in the air to this. */
  show: (layout: Layout, lifted: string | null) => void
  viewport: RefObject<HTMLElement | null>
}

/**
 * Moving a Widget between Slots by dragging it. The page is redrawn as it would be if the Widget
 * were let go now, so the stack it is over opens a gap for it, while the Widget itself follows the
 * pointer, at the size it would have there: all in the elements' own styles, so a move renders
 * nothing but the areas.
 *
 * - A release over a Slot with room saves once, if that is not where the Widget was. A release
 *   anywhere else (a full Slot, outside every Slot, the Bottom bar) puts it back, and so do Escape,
 *   a pointer the browser takes away, edit mode ending, and the Widget going from the Layout.
 * - The Slot it came from always has room for it. Another has room if nothing on the page has to
 *   get smaller for the Widget (see `fits`).
 * - Under reduced motion the Widget still follows the pointer; the gap and the landing are at once.
 * - The click a browser sends after a drag is swallowed once, so what was pressed to start one is
 *   not also pressed. So is the click after a press that was held, or that moved too little to be a
 *   drag. A link does nothing in edit mode, dragged or not.
 * - A Slot that is not marked as full takes the Widget wherever in it the pointer is: aimed at an
 *   index with no room, it goes to the nearest one that has it.
 */
export function useSlotDrag({
  arrangementOf,
  commit,
  content,
  layout,
  roomFor,
  show,
  viewport,
}: Options) {
  const { canChange, editing } = useEditMode()
  const movable = commit !== undefined && editing && canChange
  const [drag, setDrag] = useState<Drag | null>(null)

  const press = useRef<Press | null>(null)
  // The listeners on the document for as long as there is a press: aborted when it ends.
  const listening = useRef<AbortController | null>(null)
  const scrolling = useRef(0)
  /** Running while the pointer looks to have let go and its release has not been heard. */
  const waiting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const latest = useRef(layout)
  latest.current = layout

  /** Draws the Widget at its place, gliding there from under the pointer. */
  const land = useCallback(
    (held: Press, at: Layout) => {
      const from = held.item.style.transform
      show(at, null)
      held.item.classList.remove('slots__item--lifted')
      setDrag(null)
      if (window.matchMedia?.(REDUCED_MOTION).matches) return
      held.item.animate?.([{ transform: from }, { transform: held.item.style.transform }], {
        duration: LANDING_MS,
        easing: 'ease-out',
      })
    },
    [show],
  )

  /** The press is over: nothing more is listened for. */
  const endPress = useCallback(() => {
    press.current = null
    clearTimeout(waiting.current)
    waiting.current = undefined
    cancelAnimationFrame(scrolling.current)
    listening.current?.abort()
    listening.current = null
  }, [])

  /** Calls the drag off. Its release, when it comes, does nothing but swallow the click. */
  const cancel = useCallback(() => {
    const held = press.current
    if (!held || held.cancelled) return
    held.cancelled = true
    cancelAnimationFrame(scrolling.current)
    if (held.started) land(held, latest.current)
  }, [land])

  // Escape puts the Widget back, ahead of anything else Escape does: a drag is the innermost thing
  // open, so it must not also leave edit mode. Heard first, on the way down, and only while a
  // Widget is in the air.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const held = press.current
      if (event.key !== 'Escape' || !held?.started || held.cancelled) return
      event.preventDefault()
      event.stopPropagation()
      cancel()
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [cancel])

  // Edit mode ending, or the Layout becoming unchangeable, puts a Widget in the air back.
  useEffect(() => {
    if (!movable) cancel()
  }, [movable, cancel])
  useEffect(() => endPress, [endPress])

  // The Layout changed under a drag (another tab or device saved it). If the Widget is gone there is
  // nothing to drop; otherwise the drag goes on from what the Layout is now, so that letting go
  // does not put back what it was.
  useEffect(() => {
    const held = press.current
    if (!held || held.cancelled) return
    const from = placeOf(layout, held.id)
    if (!from) {
      cancel()
      return
    }
    held.from = from
    held.next = layout
    if (held.started) live.current.carryOn(held)
  }, [layout, cancel])

  /** Puts the Widget under the pointer, and opens the gap where it would land. */
  const follow = (held: Press) => {
    const root = viewport.current
    const canvas = content.current
    if (!root || !canvas) return
    const page = canvas.getBoundingClientRect()
    const point = { x: held.x - page.left, y: held.y - page.top }
    const seen = root.getBoundingClientRect()
    const isInside =
      held.x >= seen.left && held.x < seen.right && held.y >= seen.top && held.y < seen.bottom
    let next = latest.current
    let target: Slot | null = null
    if (isInside) {
      target = slotAt(point, { height: page.height, width: page.width })
      // Against the others as they are on the page now, with the gap wherever it has got to.
      const at = placeOf(held.next, held.id)
      const isDial = held.item.querySelector('[data-widget="quick-dial"]') !== null
      const { items } = arrangementOf(held.next).stacks[target]
      const own = at?.slot === target ? at.index : undefined
      const index = indexAt(point, target, items, isDial, own)
      const place = nearestWithRoom(
        roomFor(latest.current, held.from),
        { index, slot: target },
        othersIn(latest.current, held.id, target),
      )
      if (place) {
        const moved = move({ layout: latest.current }, held.id, target, place.index, () => true)
        if (moved.ok) next = moved.layout
      }
    }
    held.next = next
    show(next, held.id)
    // Once it has the size it would have there, so that it is still held by the same part of it.
    const box = held.item.firstElementChild as HTMLElement
    const x = Math.round((point.x - held.grip.x * box.offsetWidth * held.scale) * 100) / 100
    const y = Math.round((point.y - held.grip.y * box.offsetHeight * held.scale) * 100) / 100
    held.item.style.transform = `translate(${x}px, ${y}px) scale(${held.scale})`
    setDrag((was) => (!was || was.target === target ? was : { ...was, target }))
  }

  /** Marks the Slots with no room and follows the pointer, at the start and when the page changes. */
  const carryOn = (held: Press) => {
    const takes = roomFor(latest.current, held.from)
    setDrag({
      full: SLOTS.filter((slot) => !takes(slot)),
      id: held.id,
      target: held.from.slot,
    })
    follow(held)
  }

  /** Scrolls a page that scrolls while the pointer is held near its top or bottom. */
  const scrollAlong = () => {
    const held = press.current
    const root = viewport.current
    if (!held?.started || held.cancelled || root?.dataset.scrolls !== 'true') return
    const { bottom, top } = root.getBoundingClientRect()
    const under = Math.max(0, held.y - (bottom - SCROLL_EDGE))
    const over = Math.max(0, top + SCROLL_EDGE - held.y)
    if ((under > 0 || over > 0) && held.y >= top && held.y < bottom) {
      const before = root.scrollTop
      root.scrollTop += ((under - over) / SCROLL_EDGE) * SCROLL_STEP
      if (root.scrollTop !== before) follow(held)
    }
    scrolling.current = requestAnimationFrame(() => live.current.scrollAlong())
  }

  const capture = (held: Press) => {
    try {
      held.item.setPointerCapture(held.pointerId)
    } catch {
      // The pointer is gone already (a touch lifted): its release has nothing to drop.
    }
  }

  const start = (held: Press) => {
    const from = placeOf(latest.current, held.id)
    const canvas = content.current
    const drawn = from && arrangementOf(latest.current).stacks[from.slot].items[from.index]
    if (!from || !drawn || !canvas) return endPress()
    const page = canvas.getBoundingClientRect()
    held.from = from
    held.scale = drawn.scale
    held.grip = {
      x: (held.x - page.left - drawn.box.x) / drawn.box.width,
      y: (held.y - page.top - drawn.box.y) / drawn.box.height,
    }
    held.started = true
    capture(held)
    // A landing still under way would hold it: the Widget is taken from where it is going.
    for (const animation of held.item.getAnimations?.() ?? []) animation.finish()
    held.item.classList.add('slots__item--lifted')
    carryOn(held)
    scrolling.current = requestAnimationFrame(() => live.current.scrollAlong())
  }

  const onPointerDown = (event: TargetedPointerEvent<HTMLElement>) => {
    const target = event.target
    if (!movable || !(target instanceof Element)) return
    // The main button, and the one finger or pen that is the pointer. A second one is not a drag.
    if (event.button !== 0 || !event.isPrimary) return
    const held = press.current
    if (held && !held.cancelled && held.pointerId !== event.pointerId) return
    if (target.closest(OWN_PRESS)) return
    const item = target.closest<HTMLElement>('[data-slot-item]')
    const id = item?.dataset.slotItem
    const from = id && placeOf(latest.current, id)
    if (!item || !id || !from) return
    endPress()
    press.current = {
      began: event.timeStamp,
      cancelled: false,
      far: 0,
      from,
      grip: { x: 0, y: 0 },
      id,
      item,
      next: latest.current,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      scale: 1,
      started: false,
      x: event.clientX,
      y: event.clientY,
    }
    // The rest of the press is heard on the document: the pointer may be off the Widget, or off
    // the page, before a drag has taken it, and a release there must still end the press.
    const { signal } = (listening.current = new AbortController())
    const again = { capture: true, signal }
    document.addEventListener('pointerdown', (down) => live.current.pressedAgain(down), again)
    document.addEventListener('pointermove', (moved) => live.current.move(moved), { signal })
    document.addEventListener('pointerup', (up) => live.current.up(up), { signal })
    document.addEventListener('pointercancel', (stop) => live.current.stop(stop), { signal })
  }

  const onPointerMove = (event: PointerEvent) => {
    const held = press.current
    if (!held || held.pointerId !== event.pointerId) return
    // A mouse or pen that moves with no button down has been released. A touch has no button to look at.
    if (held.pointerType !== 'touch' && event.buttons === 0) {
      awaitRelease()
      return
    }
    if (waiting.current !== undefined) {
      // It had not: the drag goes on, with the pointer the browser may have taken from it.
      clearTimeout(waiting.current)
      waiting.current = undefined
      if (held.started) capture(held)
    }
    if (held.cancelled) return
    if (!held.started) {
      const far = held.pointerType === 'touch' ? TOUCH_DISTANCE : MOUSE_DISTANCE
      held.far = Math.max(held.far, Math.hypot(event.clientX - held.x, event.clientY - held.y))
      if (held.far < far) return
      // From where the press was, so that the Widget is held by the point that was pressed.
      start(held)
      if (!held.started) return
    }
    held.x = event.clientX
    held.y = event.clientY
    follow(held)
  }

  /**
   * Keeps the click that follows a drag from being a press of what is under the pointer. After a
   * release that was missed it may still come, up to the next press.
   */
  const swallowClick = (isLate = false) => {
    const swallow = (click: Event) => {
      click.stopPropagation()
      click.preventDefault()
      stop()
    }
    const stop = () => {
      window.removeEventListener('click', swallow, true)
      window.removeEventListener('pointerdown', stop, true)
      window.removeEventListener('keydown', stop, true)
    }
    window.addEventListener('click', swallow, true)
    if (!isLate) {
      setTimeout(stop, 0)
      return
    }
    window.addEventListener('pointerdown', stop, true)
    window.addEventListener('keydown', stop, true)
  }

  /**
   * Lands the Widget in the gap that is shown, and saves that if it is somewhere else. It is worked
   * out again only if the pointer `hasMoved` since, or there is no room there any more: what there is
   * room for may have changed while the pointer was still.
   */
  const drop = (held: Press, hasMoved = false) => {
    const gap = placeOf(held.next, held.id)
    if (hasMoved || !gap || !roomFor(latest.current, held.from)(gap.slot, gap.index)) follow(held)
    land(held, held.next)
    if (held.next !== latest.current) commit?.(held.next)
  }

  /**
   * The pointer looks to have let go. Its release can be right behind, so it is waited for. If it does
   * not come it was where nothing saw it (outside the window), and the Widget lands where it is shown.
   */
  const awaitRelease = () => {
    if (waiting.current !== undefined) return
    waiting.current = setTimeout(() => {
      if (press.current?.started) swallowClick(true)
      live.current.missed()
    }, MISSED_MS)
  }

  /** The release that was waited for did not come: the press is over. */
  const missed = () => {
    const held = press.current
    endPress()
    if (held?.started && !held.cancelled) drop(held)
  }

  /**
   * The same pointer pressing again, on anything: the release of the last press was missed, and it is
   * over before this one is heard by what it is on.
   */
  const onPressedAgain = (event: PointerEvent) => {
    if (press.current?.pointerId !== event.pointerId) return
    if (waiting.current !== undefined) {
      missed()
      return
    }
    cancel()
    endPress()
  }

  const onPointerUp = (event: PointerEvent) => {
    const held = press.current
    if (!held || held.pointerId !== event.pointerId) return
    endPress()
    const isHeld = event.timeStamp - held.began > CLICK_MS
    const isWobble = held.pointerType !== 'touch' && held.far > CLICK_DISTANCE
    if (!held.started && !isHeld && !isWobble) return
    swallowClick()
    if (held.cancelled || !held.started) return
    const hasMoved = event.clientX !== held.x || event.clientY !== held.y
    held.x = event.clientX
    held.y = event.clientY
    drop(held, hasMoved)
  }

  // The browser took the pointer for something else (a touch became a scroll): there is no
  // release to wait for.
  const onPointerCancel = (event: PointerEvent) => {
    if (press.current?.pointerId !== event.pointerId) return
    cancel()
    endPress()
  }

  // What the document's listeners call: the latest render's, which close over nothing but refs.
  const calls = {
    carryOn,
    missed,
    move: onPointerMove,
    pressedAgain: onPressedAgain,
    scrollAlong,
    stop: onPointerCancel,
    up: onPointerUp,
  }
  const live = useRef(calls)
  live.current = calls

  // The Widget lost the pointer with no release: it was taken out of the page, or the browser found no
  // button down, which it says before the move that shows it. Only its own: a touch is held by
  // whatever it fell on, and taking it for the Widget lets go of that first.
  const onLostPointerCapture = (event: TargetedPointerEvent<HTMLElement>) => {
    const held = press.current
    if (held?.pointerId !== event.pointerId || event.target !== held.item) return
    if (held.item.isConnected) awaitRelease()
    else cancel()
  }

  // Not a menu in the middle of a drag, nor from a finger resting on a link before one.
  const onContextMenu = (event: Event) => {
    const held = press.current
    if (held && (held.started || held.pointerType === 'touch')) event.preventDefault()
  }

  const onClickCapture = (event: Event) => {
    if (editing && event.target instanceof Element && event.target.closest('a')) {
      event.preventDefault()
    }
  }

  // The browser's own dragging of a link or an image would take the pointer.
  const onDragStart = (event: Event) => {
    if (editing) event.preventDefault()
  }

  return {
    drag,
    handlers: { onClickCapture, onContextMenu, onDragStart, onLostPointerCapture, onPointerDown },
    movable,
  }
}
