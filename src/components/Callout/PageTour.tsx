import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'

import { useAddMenuControl } from '@/components/AddMenu/useAddMenuControl'
import { useEditMode } from '@/components/EditMode/useEditMode'
import { Welcome } from '@/components/Welcome/Welcome'
import type { Layout } from '@/layout/slots'
import { type PageState, TOUR, type TourStop } from '@/onboarding/callouts'
import { COPY } from '@/onboarding/copy'
import { pageFacts } from '@/onboarding/pageFacts'
import { findTarget } from '@/onboarding/target'
import { planTour, type TourPlan } from '@/onboarding/tour'
import { useStrayPress } from '@/onboarding/useStrayPress'

import { Callout } from './Callout'

/**
 * How long a stop waits for its target to be on the page before the tour goes on without it.
 * Long enough for a widget's setup button to arrive after an answer from the browser; a target
 * that was never going to come costs this once.
 */
export const MISSING_MS = 1_500

/** What is on the page and is not for editing it: the photo's credit and the other buttons. */
const NOT_EDITING = '.credit, .controls > .control:not([data-edit-toggle])'

const widgetIds = ({ widgets }: Layout) =>
  widgets.flatMap((widget) => (widget.kind === 'malformed' ? [] : [widget.placed.id]))

type PageTourProps = {
  /** How many stops come after the settings panel's, for the count. */
  after?: number
  /** Whether a stray press asks before ending it: the new install's tour, and not an update's walk. */
  asks?: boolean
  closeInfo?: () => void
  /** The Layout changes made on this page, to tell an added Widget from one that arrives. */
  edits?: { current: readonly unknown[] }
  /** The Layout, for placing a note again when it moves a widget. */
  layout: Layout
  /** The run is over, without the settings panel's stops: dismissed, or ended by hand. */
  onEnd: () => void
  /** The page's stops are done: the settings panel's come next. */
  onFinish: (plan: TourPlan) => void
  /** Opens photo details without taking focus from this callout. */
  openInfo?: () => void
  /** The stops to plan from; the tour of a new install. */
  stops?: readonly TourStop[]
}

/**
 * The page's part of the guided tour a new install is offered by the welcome: one note at a time,
 * beside what it is about. Next brings the page to the next stop, so each is seen as it is
 * described: it goes into edit mode and opens the Add menu (without moving focus off its own
 * button, which keeps focus from stop to stop). Nothing in the Layout changes, and nothing is stored.
 *
 * It puts back what it did: edit mode (if it was the tour that went into it) and the Add menu
 * are left when the tour ends or is dismissed, and on Next from the last stop. Leaving edit mode
 * by hand goes on to the settings (it ends an update's walk), and so does opening the settings (the page, which draws this, stops
 * drawing it). A stop whose target is not on the page after `MISSING_MS` is skipped, not waited
 * for.
 *
 * Drawn inside the edit mode provider and the Add menu's, as `PageNews` is.
 */
export function PageTour({
  after = 0,
  asks = true,
  closeInfo,
  edits,
  layout,
  onEnd,
  onFinish,
  openInfo,
  stops = TOUR,
}: PageTourProps) {
  const { canChange, editing, enter, leave } = useEditMode()
  const menu = useAddMenuControl()
  // Worked out once the page has drawn, from what it has: see `pageFacts`.
  const [plan, setPlan] = useState<TourPlan | null>(null)
  const [index, setIndex] = useState(0)
  const [asking, setAsking] = useState(false)
  const leaveAnswer = useRef<'leave' | 'stay' | null>(null)
  // Whether it was the tour that put the page in edit mode, and whether it has been seen on.
  const entered = useRef(false)
  const sawEditing = useRef(false)
  // The Widgets there were, to tell when the person has added one at the stop that says so.
  const widgets = useRef(widgetIds(layout))
  const edited = useRef(edits?.current.length)

  // The latest of everything the callbacks below use; they run later than the render they are in.
  const latest = useRef({ closeInfo, editing, enter, leave, menu, onEnd, onFinish, openInfo, plan })
  latest.current = { closeInfo, editing, enter, leave, menu, onEnd, onFinish, openInfo, plan }

  useLayoutEffect(() => {
    const next = planTour(pageFacts(canChange), stops, after)
    setPlan(next)
    if (next.page.length === 0) latest.current.onFinish(next)
    // Once: a tour does not change its stops as the page does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Apply the first stop after its page controls have mounted. A phase 3 walk starts in edit mode
  // with Add open, so asking for the menu before Controls has rendered it can lose that request.
  useEffect(() => {
    const first = plan?.page[0]
    if (first && (first.show.adding || first.show.editing || first.show.info)) bring(first.show)
    // Once: the walk does not change its first stop after it starts.
  }, [plan])

  // The tour starts from the welcome, a modal: closing it leaves focus on nothing, and the note is
  // before the Widgets and the Bottom bar in the document, so Tab would start after it. Focus goes to
  // the note's button, where it then stays from stop to stop; if it is on something, it is left.
  useEffect(() => {
    if (!plan) return
    const active = document.activeElement
    if (active && active !== document.body) return
    document.querySelector<HTMLElement>('.callout--beside .callout__action')?.focus()
  }, [plan])

  /** Brings the page to what a stop describes. */
  const bring = ({ adding, editing: wantEditing, info: wantInfo }: PageState) => {
    const now = latest.current
    if (wantEditing && !now.editing) {
      entered.current = true
      now.enter()
    } else if (!wantEditing && now.editing) {
      now.leave()
    }
    now.menu?.setOpen(adding, { quiet: true })
    if (wantInfo) now.openInfo?.()
    else now.closeInfo?.()
  }

  const go = (next: number, { added = false } = {}) => {
    const { onFinish: finish, plan: current } = latest.current
    if (!current) return
    const to = current.page[next]?.afterAdding && !added ? next + 1 : next
    const stop = current.page[to]
    if (!stop) {
      // Next from the last page stop leaves edit mode, as pressing Done would.
      latest.current.leave()
      finish(current)
      return
    }
    // A note whose target is not on the page is not drawn, and its Next button, which has focus,
    // would be taken off the page and put back as another one. So the page and the note are not
    // changed together: the note moves on after the page has drawn what the next stop points
    // into (the Add menu opens first), and before the page takes away what the last one pointed
    // into (the Add menu shuts after).
    if (stop.show.adding) {
      bring(stop.show)
      queueMicrotask(() => setIndex(to))
    } else {
      setIndex(to)
      queueMicrotask(() => bring(stop.show))
    }
  }

  // The page is put back whenever the tour goes, however it goes. A layout effect, as its cleanup
  // runs while the note is still on the page.
  useLayoutEffect(
    () => () => {
      const now = latest.current
      if (entered.current) now.leave()
      now.menu?.setOpen(false)
      now.closeInfo?.()
      // Focus on the note, or on nothing because the note has gone (Escape, E and Done end the
      // run from the keyboard with it on Next): to the Edit button, so that a keyboard is not
      // dropped at the top of the page. On anything else, it is the person's and is left.
      const focused = document.activeElement
      if (!focused || focused === document.body || focused.closest('.callout')) {
        document.querySelector<HTMLElement>('[data-edit-toggle]')?.focus()
      }
    },
    [],
  )

  // Edit mode changing under the tour, by hand: on the Edit stop that is the person doing what it
  // says (go on). On a stop after it, leaving edit mode goes on to what comes after editing in a new
  // install's tour, whose words say to press Done, and is the end of an update's walk.
  useEffect(() => {
    const stop = plan?.page[index]
    if (!stop) return
    // When the run starts on an Add stop, the menu is requested alongside entering edit mode.
    // Reopen it after that mode has drawn the Add menu, in case its transition shut the request.
    if (stop.show.adding && editing) latest.current.menu?.setOpen(true, { quiet: true })
    if (stop.show.editing) {
      if (editing) sawEditing.current = true
      else if (sawEditing.current && asks) go(plan!.page.length)
      else if (sawEditing.current) latest.current.onEnd()
    } else if (editing && !entered.current) {
      go(index + 1)
    }
    // `go` is from the latest render by way of `latest`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, index, plan])

  useEffect(() => {
    const had = widgets.current
    widgets.current = widgetIds(layout)
    const isOwn = edits?.current.length !== edited.current
    edited.current = edits?.current.length
    const added = isOwn && widgets.current.some((id) => !had.includes(id))
    if (added && plan?.page[index]?.show.adding && plan.page[index + 1]?.afterAdding) {
      go(index + 1, { added })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout])

  const stop = plan?.page[index]
  useEffect(() => {
    if (asking || !leaveAnswer.current) return
    const choice = leaveAnswer.current
    leaveAnswer.current = null
    if (choice === 'stay') {
      document.querySelector<HTMLElement>('.callout--beside .callout__action')?.focus()
    } else {
      document.querySelector<HTMLElement>('[data-edit-toggle]')?.focus()
      latest.current.onEnd()
    }
  }, [asking])
  useStrayPress(
    asks && !!stop,
    (pressed) => {
      // Setting up the new Widget is the point of it. What is not part of that still asks.
      if (stop?.afterAdding) return !pressed?.closest(NOT_EDITING)
      // Done is not a way out of the tour: it goes on.
      if (stop?.show.editing && pressed?.closest('[data-edit-toggle]')) return true
      const target = stop ? findTarget(stop.target) : null
      return target?.closest('.add-menu') ?? target
    },
    () => setAsking(true),
  )

  // A stop whose target never comes, or is closed by hand (photo details, the Add menu), is skipped.
  // Asked again whenever the page changes under it, so a target that is there in time keeps its stop.
  useEffect(() => {
    if (!stop) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const look = () => {
      if (findTarget(stop.target) !== null) {
        clearTimeout(timer)
        timer = undefined
        return
      }
      timer ??= setTimeout(() => {
        timer = undefined
        if (findTarget(stop.target) === null) go(index + 1)
      }, MISSING_MS)
    }
    look()
    const watcher = new MutationObserver(look)
    watcher.observe(document.body, { childList: true, subtree: true })
    return () => {
      clearTimeout(timer)
      watcher.disconnect()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stop, index, editing, layout])

  if (!plan || !stop) return null

  const dismiss = () => {
    // Focus was on the note's button, which is about to go: to the Edit button, not the page.
    if (document.activeElement?.closest('.callout, .dialog')) {
      document.querySelector<HTMLElement>('[data-edit-toggle]')?.focus()
    }
    latest.current.onEnd()
  }

  return (
    <>
      <Callout
        action={{ label: COPY['tour.next'], onClick: () => go(index + 1) }}
        body={stop.body}
        layout={layout}
        onDismiss={dismiss}
        onEscape={dismiss}
        progress={`${stop.number} of ${plan.total}`}
        takesLostFocus
        target={stop.target}
        title={stop.title}
      />
      {asking && (
        <Welcome
          tourLeave={{
            onLeave: () => {
              leaveAnswer.current = 'leave'
              setAsking(false)
            },
            onStay: () => {
              leaveAnswer.current = 'stay'
              setAsking(false)
            },
          }}
        />
      )}
    </>
  )
}
