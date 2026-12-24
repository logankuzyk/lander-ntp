import {
  type PageState,
  type PageTourStop,
  type SettingsStop,
  TOUR,
  type TourStop,
} from './callouts'
import type { CalloutTarget } from './target'

/** What the page has, which decides the stops of its tour. */
export type PageFacts = {
  /** Whether the Layout may be changed here: false while a newer version of the page wrote it. */
  canChange: boolean
  /** The target of the first item in the Add menu, such as `menu:clock`; null if it has none. */
  menu: CalloutTarget | null
  /** Whether a Widget is waiting for the person to set it up (it shows a setup button). */
  setup: boolean
  /** The target of the first Widget on the page, such as `widget:clock`; null for an empty page. */
  widget: CalloutTarget | null
}

/** A stop on the page, ready to draw: its target is a real one. */
export type PlannedStop = {
  /** Only for someone who added a Widget at the stop before. */
  afterAdding: boolean
  body: string
  id: string
  /** Where it is in the whole tour, counting the settings panel's stops: "3 of 7". */
  number: number
  /** What the page is doing while it is up. */
  show: PageState
  target: CalloutTarget
  title: string
}

export type TourPlan = {
  page: PlannedStop[]
  /** The stops the settings panel draws itself, after the last one on the page. */
  settings: SettingsStop[]
  /** How many of the stops are on the page, one that only some see not counted. */
  shown: number
  /** How many stops the tour has, on the page, in the panel and after it. */
  total: number
}

const isSettingsStop = (stop: TourStop): stop is SettingsStop => stop.section !== undefined

/** The stops the settings panel draws, in order: the last of the tour. */
export const SETTINGS_TOUR: readonly SettingsStop[] = TOUR.filter(isSettingsStop)

const bodyOf = (stop: PageTourStop, facts: PageFacts) => {
  if (!facts.canChange && stop.readOnlyBody) return stop.readOnlyBody
  const more = import.meta.env.BROWSER === 'chrome' ? stop.inChrome : undefined
  return [stop.body, more, stop.unlessSetup].filter(Boolean).join(' ')
}

/**
 * The tour for a page that has `facts`. The setup button has no stop of its own: the Add stop
 * says it in a sentence. A Layout that cannot be changed has none of the stops that tell the
 * person to change something. Pure: it reads nothing from the page.
 */
export function planTour(
  facts: PageFacts,
  stops: readonly TourStop[] = TOUR,
  /** How many stops come after the panel's. */
  after = 0,
): TourPlan {
  const page: PlannedStop[] = []
  let shown = 0
  for (const stop of stops) {
    if (isSettingsStop(stop)) continue
    if (stop.changes && !facts.canChange) continue
    if (stop.when === 'widget' && facts.widget === null) continue
    if (stop.when === 'setup' && !facts.setup) continue
    const target =
      stop.target === 'widget'
        ? facts.widget
        : stop.target === 'menu-item'
          ? facts.menu
          : stop.target
    if (target === null) continue
    const afterAdding = stop.afterAdding === true
    // There is nothing to add from.
    if (afterAdding && !page.at(-1)?.show.adding) continue
    if (!afterAdding) shown += 1
    page.push({
      afterAdding,
      body: bodyOf(stop, facts),
      id: stop.id,
      number: shown,
      show: stop.show,
      target,
      title: stop.title,
    })
  }
  const settings = stops.filter(isSettingsStop)
  return { page, settings, shown, total: shown + settings.length + after }
}
