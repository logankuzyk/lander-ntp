import type { Meta, StoryObj } from '@storybook/preact-vite'
import { userEvent } from 'storybook/test'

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
 * The Clock held by its handle, at its bottom right corner, two columns and a row bigger: the
 * Clock grows with the pointer, and an outline shows the cells it will have (6 by 3 from column
 * 3, row 3). The pointer is still down, so nothing has been saved.
 */

/**
 * The Clock can be changed among its three declared sizes in its Options popover.
 */

/**
 * The Clock pulled exactly to its smallest size, 3 by 2: the outline remains allowed.
 */

/**
 * The Clock pulled over the Weather beside it: the outline is red and dashed, because the size
 * is refused. Letting go would put the Clock back at the size it had, with no error and nothing
 * saved.
 */

/**
 * Resizing with the system asking for reduced motion: the Clock does not follow the pointer, it
 * is the whole cells it will have. It is held a little off the cell, so following would show.
 */

/**
 * The Clock picked up from the keyboard (Enter on its frame): lifted above the others, with an
 * outline of where it would be put down, which is where it is. Arrow keys move it, Shift and the
 * arrows resize it, Enter puts it down and Escape puts it back. A screen reader hears "Clock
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
 * The Clock picked up and made two columns wider and a row taller with Shift and the arrow keys:
 * 6 by 3 from column 3, row 3. It lays itself out in the size it will be as each key is pressed.
 */

/**
 * Shift and the right arrow pressed more times than the Clock has room for: it stops at its
 * largest width, 8 columns, and says "Largest size". Shift and the left arrow stops it at its
 * smallest, 3 columns, the same way.
 */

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
