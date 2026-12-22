import type { Meta, StoryObj } from '@storybook/preact-vite'
import { expect, userEvent, waitFor } from 'storybook/test'

import { App } from '@/entrypoints/newtab/App'
import { PAGE_SEEDS, seedPage } from '@/test/seed'

import { holdDrag } from '../../../.storybook/holdDrag'
import { startEditing } from '../../../.storybook/startEditing'

// The whole page, as `App` stories are: no `withPage`. Each story seeds the storage it needs, and
// makes no request. They fill the window; the toolbar's Viewport menu has the sizes to look at,
// and only the two stories about a small window set their own. The seeds are in PAGE_SEEDS, where
// src/test/seed.test.tsx checks each draws what its story says.
const meta = {
  component: App,
  title: 'Slots',
} satisfies Meta<typeof App>
export default meta

type Story = StoryObj<typeof meta>

/**
 * The seeded readings are fresh for 30 minutes. A story left open longer would ask Open-Meteo
 * for new ones: a request that never settles keeps the reading and sends nothing.
 */
function sendNothing() {
  const real = globalThis.fetch
  globalThis.fetch = () => new Promise<Response>(() => {})
  return () => {
    globalThis.fetch = real
  }
}

const seeded = (seed: Parameters<typeof seedPage>[0]) => async () => {
  await seedPage(seed)
  return sendNothing()
}

/** Nothing stored but the defaults: the Clock alone, in the middle. */
export const NewInstall: Story = { beforeEach: seeded(PAGE_SEEDS.slotsNewInstall) }

/** Updated from 0.2.3 with the Clock and the Weather on: the page as it was. */
export const UpdatedClockAndWeather: Story = {
  beforeEach: seeded(PAGE_SEEDS.slotsUpdatedClockAndWeather),
}

/** A Clock with seconds stays in the middle. */
export const ClockWithSeconds: Story = { beforeEach: seeded(PAGE_SEEDS.slotsClockWithSeconds) }

/** Both off: nothing over the photo. */
export const Empty: Story = { beforeEach: seeded(PAGE_SEEDS.slotsEmpty) }

/** The Widget limit: a Widget in eight of the nine Slots. */
export const EightWidgets: Story = { beforeEach: seeded(PAGE_SEEDS.slotsEightWidgets) }

/**
 * A stored Layout of nine Widgets, one over the Widget limit (two devices that each added one, say):
 * it loads whole and every Widget is drawn. Nothing is removed or hidden; only adding is off.
 */
export const NineWidgets: Story = { beforeEach: seeded(PAGE_SEEDS.slotsNineWidgets) }

/** The three Slots of a column share its height, and one of them holds two Widgets. */
export const FullColumn: Story = { beforeEach: seeded(PAGE_SEEDS.slotsFullColumn) }

/** A Layout a phase 3 test build stored in cells: each Widget is in the Slot its cells were in. */
export const FromCells: Story = { beforeEach: seeded(PAGE_SEEDS.slotsFromCells) }

/** A phone's width: what does not fit is smaller, together, and nothing overlaps. */
export const SmallWindow: Story = {
  beforeEach: seeded(PAGE_SEEDS.slotsFullColumn),
  globals: { viewport: { isRotated: false, value: 'phone390' } },
}

/** A tall Widget at the side and a wide one in the middle, at a phone's width: one under the other. */
export const SmallWindowCrossing: Story = {
  beforeEach: seeded(PAGE_SEEDS.slotsCrossing),
  globals: { viewport: { isRotated: false, value: 'phone390' } },
}

/** Too short even at the smallest scale: the page scrolls, under a Bottom bar that stays put. */
export const Scrolls: Story = {
  beforeEach: seeded(PAGE_SEEDS.slotsFullColumn),
  globals: { viewport: { isRotated: false, value: 'short1366' } },
}

/** Quick dials next to each other in the middle column are a row. */
export const QuickDialRow: Story = { beforeEach: seeded(PAGE_SEEDS.slotsQuickDialRow) }

/** Ten of them on a phone, where the row wraps: it is read as text is, from its top line. */
export const QuickDialRowWraps: Story = {
  beforeEach: seeded(PAGE_SEEDS.slotsQuickDialRowWraps),
  globals: { viewport: { isRotated: false, value: 'phone390' } },
}
export const QuickDialRowOfTen: Story = {
  beforeEach: seeded(PAGE_SEEDS.slotsQuickDialRowWraps),
}

/** Down the sides each is a line of its own, with its icon on the outside. */
export const QuickDialSides: Story = { beforeEach: seeded(PAGE_SEEDS.slotsQuickDialSides) }

/** A row in edit mode: each frame, name and pair of buttons is clear of the next. */
export const EditingQuickDialRow: Story = {
  beforeEach: seeded(PAGE_SEEDS.slotsQuickDialRow),
  play: async ({ canvasElement }) => {
    await startEditing(canvasElement)
  },
}

/**
 * Edit mode, entered by pressing Edit as a person would (it is page state, so nothing is
 * seeded for it): a frame with its name on each Widget.
 */
export const EditingTwoWidgets: Story = {
  beforeEach: seeded(PAGE_SEEDS.slotsUpdatedClockAndWeather),
  play: async ({ canvasElement }) => {
    await startEditing(canvasElement)
  },
}

/**
 * Edit mode with two Weathers in one Slot, for Victoria and for Vancouver: each frame's name says
 * its place, so the two can be told apart (to the eye and to a screen reader).
 */
export const EditingTwoWeathers: Story = {
  beforeEach: seeded(PAGE_SEEDS.slotsTwoWeathers),
  play: async ({ canvasElement }) => {
    await startEditing(canvasElement)
  },
}

/** Edit mode at the Widget limit: every frame, name and button is clear of the next Widget's. */
export const EditingEightWidgets: Story = {
  beforeEach: seeded(PAGE_SEEDS.slotsEightWidgets),
  play: async ({ canvasElement }) => {
    await startEditing(canvasElement)
  },
}

/** Edit mode with the first Widget reached by Tab: the focus ring on its frame. */
export const EditingFocused: Story = {
  beforeEach: seeded(PAGE_SEEDS.slotsUpdatedClockAndWeather),
  play: async ({ canvasElement }) => {
    const canvas = await startEditing(canvasElement)
    // Where Tab goes first: the frames come before the Bottom bar in the page.
    const [first] = await canvas.findAllByRole('group')
    first?.focus()
  },
}

/**
 * A Widget just removed with its × (pressed in the story as a person would): the Clock is gone,
 * the notice says "Clock removed." with Undo above the Bottom bar. Nothing comes after the Clock
 * in reading order, so focus has moved to Done. The notice goes by itself after 8 seconds, so a
 * story left open long enough shows the page without it.
 */
export const EditingWithUndo: Story = {
  beforeEach: seeded(PAGE_SEEDS.slotsUpdatedClockAndWeather),
  play: async ({ canvasElement }) => {
    const canvas = await startEditing(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Remove Clock' }))
  },
}

/** The Clock held over the top right: the nine areas, and the gap open under the Weather for it. */
export const Dragging: Story = {
  beforeEach: seeded(PAGE_SEEDS.slotsUpdatedClockAndWeather),
  play: async ({ canvasElement }) => {
    const canvas = await startEditing(canvasElement)
    await holdDrag(await canvas.findByRole('group', { name: 'Clock' }), [0.75, 0.2])
    await waitFor(() =>
      expect(canvasElement.querySelectorAll('.slots__area')[2]).toHaveAttribute(
        'data-target',
        'true',
      ),
    )
  },
}

/** The Weather held over a column with no room: its areas are dashed, and no gap opens. */
export const DraggingToFull: Story = {
  beforeEach: seeded(PAGE_SEEDS.slotsFullLeftColumn),
  play: async ({ canvasElement }) => {
    const canvas = await startEditing(canvasElement)
    await holdDrag(await canvas.findByRole('group', { name: 'Weather, Victoria' }), [0.2, 0.5])
    await waitFor(() =>
      expect(canvasElement.querySelectorAll('.slots__area')[3]).toHaveAttribute(
        'data-full',
        'true',
      ),
    )
  },
}

/** The Clock picked up from the keyboard and moved to the top right, under the Weather. */
export const KeyboardMoved: Story = {
  beforeEach: seeded(PAGE_SEEDS.slotsUpdatedClockAndWeather),
  play: async ({ canvasElement }) => {
    const canvas = await startEditing(canvasElement)
    const clock = await canvas.findByRole('group', { name: 'Clock' })
    clock.focus()
    await userEvent.keyboard('{Enter}{ArrowRight}{ArrowUp}')
    await expect(canvas.getByText('Top right, second of two.')).toBeInTheDocument()
  },
}

/** A stored unknown Widget: its place is held for a newer Lander to understand. */
export const UnknownType: Story = { beforeEach: seeded(PAGE_SEEDS.newerLayout) }

/** A newer Layout in edit mode: what this version understands stays visible and read-only. */
export const NewerLayoutEditing: Story = {
  beforeEach: seeded(PAGE_SEEDS.newerLayout),
  play: async ({ canvasElement }) => {
    await startEditing(canvasElement)
  },
}
