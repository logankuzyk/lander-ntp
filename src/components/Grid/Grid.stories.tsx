import type { Meta, StoryObj } from '@storybook/preact-vite'
import { userEvent, within } from 'storybook/test'

import { App } from '@/entrypoints/newtab/App'
import { PAGE_SEEDS, seedPage } from '@/test/seed'

import { holdDrag } from '../../../.storybook/holdDrag'
import { arrows, holdKeys } from '../../../.storybook/holdKeys'
import { startEditing } from '../../../.storybook/startEditing'

// The whole page, as `App` stories are: no `withPage`. Each story seeds the storage it needs, and
// makes no request. They fill the window; the toolbar's Viewport menu has the two sizes to look
// at, 1440 by 900 and 1366 by 768 (a story that sets `globals.viewport` would lock the menu, so
// none does). The seeds are in PAGE_SEEDS, where src/test/seed.test.tsx checks each
// draws what its story says.
const meta = {
  component: App,
  title: 'Grid',
} satisfies Meta<typeof App>
export default meta

type Story = StoryObj<typeof meta>

/** Nothing stored but the defaults: the Clock alone, in the middle (column 4, row 4, 6 by 3). */
export const NewInstall: Story = {
  beforeEach: () => seedPage(PAGE_SEEDS.gridNewInstall),
}

/**
 * Updated with the Clock and the Weather on: the Layout is worked out from the settings, the
 * Weather in the top right corner (column 12, row 1, 1 by 1) and the Clock where it was.
 */
export const UpdatedClockAndWeather: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.gridUpdatedClockAndWeather)
    return sendNothing()
  },
}

/** A Clock with seconds takes six columns, from column 4, so it stays in the middle. */
export const ClockWithSeconds: Story = {
  beforeEach: () => seedPage(PAGE_SEEDS.gridClockWithSeconds),
}

/** Both off: the Grid is there and empty, over the photo. */
export const Empty: Story = {
  beforeEach: () => seedPage(PAGE_SEEDS.gridEmpty),
}

/** Eight Widgets in a stored Layout: four Clocks and four Weathers. */
export const EightWidgets: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.gridEightWidgets)
    return sendNothing()
  },
}

/**
 * A stored Layout of nine Widgets, one over the Widget limit (two devices that each added one, say):
 * it loads whole and every Widget is drawn. Nothing is removed or hidden; only adding is off.
 */
export const NineWidgets: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.gridNineWidgets)
    return sendNothing()
  },
}

/**
 * Edit mode, entered by pressing Edit as a person would (it is page state, so nothing is
 * seeded for it): the dots over the Grid, and a frame with its name on each Widget. Here the
 * Weather in the top right corner and the Clock in the middle.
 */
export const EditingTwoWidgets: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.gridUpdatedClockAndWeather)
    return sendNothing()
  },
  play: async ({ canvasElement }) => {
    await startEditing(canvasElement)
  },
}

/**
 * Edit mode with two Weathers, for Victoria and for Vancouver: each frame's name says its place,
 * so the two can be told apart (to the eye and to a screen reader).
 */
export const EditingTwoWeathers: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.gridTwoWeathers)
    return sendNothing()
  },
  play: async ({ canvasElement }) => {
    await startEditing(canvasElement)
  },
}

/** Edit mode with no Widgets: the dots alone. */
export const EditingEmpty: Story = {
  beforeEach: () => seedPage(PAGE_SEEDS.gridEmpty),
  play: async ({ canvasElement }) => {
    await startEditing(canvasElement)
  },
}

/** Edit mode with the first Widget reached by Tab: the focus ring on its frame. */
export const EditingFocused: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.gridUpdatedClockAndWeather)
    return sendNothing()
  },
  play: async ({ canvasElement }) => {
    const canvas = await startEditing(canvasElement)
    // Where Tab goes first: the frames come before the Bottom bar in the page.
    const [first] = await canvas.findAllByRole('group')
    first?.focus()
  },
}

/** The Clock's Large size is unavailable because the Weather is in its way. */
export const SizeBlockedByNeighbour: Story = {
  beforeEach: async () => {
    const seed = structuredClone(PAGE_SEEDS.gridResizeBeside)
    const layout = seed.layout as { widgets: Array<Record<string, unknown>> }
    const [clock, weather] = layout.widgets
    if (!clock || !weather) throw new Error('the seeded Clock and Weather are on the Grid')
    Object.assign(clock, { col: 1, h: 2, row: 4, w: 4 })
    Object.assign(weather, { col: 5, h: 2, row: 4, w: 2 })
    await seedPage(seed)
    return sendNothing()
  },
  play: async ({ canvasElement }) => {
    const canvas = await startEditing(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Clock options' }))
    const dialog = await canvas.findByRole('dialog', { name: 'Clock options' })
    await userEvent.click(await within(dialog).findByRole('combobox', { name: 'Size' }))
    await within(dialog).findByRole('option', {
      name: 'Large — No room next to another Widget.',
    })
  },
}

/** Prevents a long-lived story from sending requests to a source. */
function sendNothing() {
  const real = globalThis.fetch
  globalThis.fetch = () => new Promise<Response>(() => {})
  return () => {
    globalThis.fetch = real
  }
}

/**
 * A Widget just removed with its × (pressed in the story as a person would): the Clock is gone,
 * the notice says "Clock removed." with Undo above the Bottom bar. Nothing comes after the Clock
 * in reading order (the Weather is in row 1, before it), so focus has moved to Done. The notice
 * goes by itself after 8 seconds, so a story left open long enough shows the Grid without it.
 */
export const EditingWithUndo: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.gridUpdatedClockAndWeather)
    return sendNothing()
  },
  play: async ({ canvasElement }) => {
    const canvas = await startEditing(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Remove Clock' }))
  },
}

/**
 * The Clock picked up and held two columns left and one row down: it is drawn in the cells it will
 * land in (column 3, row 5), and glides there from cell to cell as the pointer moves. The pointer
 * is still down, so nothing has been saved.
 */
export const Dragging: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.gridUpdatedClockAndWeather)
    return sendNothing()
  },
  play: async ({ canvasElement }) => {
    await holdDrag(canvasElement, 'Clock', { cols: -2, rows: 1 })
  },
}

/**
 * The Clock held over the Weather in the top right corner: it does not go over the Weather, but
 * slides along it to the nearest cell it may be put down in, which is where letting go puts it.
 */
export const DraggingBlocked: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.gridUpdatedClockAndWeather)
    return sendNothing()
  },
  play: async ({ canvasElement }) => {
    await holdDrag(canvasElement, 'Clock', { cols: 4, rows: -3 })
  },
}

/**
 * Dragging with the system asking for reduced motion: the Clock jumps from cell to cell instead of
 * gliding. It is held a little off the cell, so a Clock under the pointer would show.
 */
export const DraggingReducedMotion: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.gridUpdatedClockAndWeather)
    const restoreFetch = sendNothing()
    const real = window.matchMedia.bind(window)
    // Only the question about motion is answered differently; its answer never changes here.
    window.matchMedia = (query: string) =>
      query.includes('prefers-reduced-motion')
        ? ({
            addEventListener: () => {},
            matches: true,
            media: query,
            removeEventListener: () => {},
          } as unknown as MediaQueryList)
        : real(query)
    return () => {
      window.matchMedia = real
      restoreFetch()
    }
  },
  play: async ({ canvasElement }) => {
    await holdDrag(canvasElement, 'Clock', { cols: -2.3, rows: 1 })
  },
}

/**
 * The Clock picked up from the keyboard (Enter on its frame): lifted above the others, with an
 * outline of where it would be put down, which is where it is. Arrow keys move it, Enter puts it
 * down and Escape puts it back. A screen reader hears "Clock
 * picked up at column 5, row 4" and the keys. Nothing is saved until it is put down.
 */
export const KeyboardPickedUp: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.gridUpdatedClockAndWeather)
    return sendNothing()
  },
  play: async ({ canvasElement }) => {
    await holdKeys(canvasElement, 'Clock')
  },
}

/**
 * The Clock picked up and moved two columns right and a row down with the arrow keys (it was at
 * column 3, row 3): it is drawn in the cells it would be put down in, one step at a time.
 */
export const KeyboardMoved: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.gridResizeRoom)
    return sendNothing()
  },
  play: async ({ canvasElement }) => {
    await holdKeys(canvasElement, 'Clock', [...arrows('Right', 2), ...arrows('Down', 1)])
  },
}

/**
 * The Clock walked with the arrow keys over the Weather in the top right corner: the outline is
 * red and dashed, because the place is refused, and a screen reader hears "Another widget is
 * there". Enter would not put it down; the arrows carry it on past the Weather, or Escape puts it
 * back.
 */
export const KeyboardRefused: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.gridUpdatedClockAndWeather)
    return sendNothing()
  },
  play: async ({ canvasElement }) => {
    await holdKeys(canvasElement, 'Clock', [...arrows('Up', 3), ...arrows('Right', 4)])
  },
}

/**
 * The Clock pushed left past the Grid's edge: it stops at column 1 and says "Edge of the grid"
 * instead of going off it.
 */
export const KeyboardGridEdge: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.gridResizeRoom)
    return sendNothing()
  },
  play: async ({ canvasElement }) => {
    await holdKeys(canvasElement, 'Clock', arrows('Left', 5))
  },
}

/** A stored unknown Widget: its place is held for a newer Lander to understand. */
export const UnknownType: Story = {
  beforeEach: () => seedPage(PAGE_SEEDS.newerLayout),
}

/** A newer Layout in edit mode: what this version understands stays visible and read-only. */
export const NewerLayoutEditing: Story = {
  beforeEach: () => seedPage(PAGE_SEEDS.newerLayout),
  play: async ({ canvasElement }) => {
    await startEditing(canvasElement)
  },
}
