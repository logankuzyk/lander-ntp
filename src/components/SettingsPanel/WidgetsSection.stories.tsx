import type { Meta, StoryObj } from '@storybook/preact-vite'
import { expect, userEvent, within } from 'storybook/test'

import { App } from '@/entrypoints/newtab/App'
import { PAGE_SEEDS, seedPage } from '@/test/seed'

import { locationNotAllowed } from '../../../.storybook/browserStubs'

// The whole page with the settings open on Widgets, as a person gets there, so that a change in the
// list shows on the Widget behind it. Storage is seeded and no request is made. They fill the
// window; the toolbar's Viewport menu has the sizes to look at.
const meta = {
  component: App,
  title: 'SettingsPanel/Widgets',
} satisfies Meta<typeof App>
export default meta

type Story = StoryObj<typeof meta>

/** The seeded readings are fresh for 30 minutes; a request that never settles keeps them after. */
function sendNothing() {
  const real = globalThis.fetch
  globalThis.fetch = () => new Promise<Response>(() => {})
  return () => {
    globalThis.fetch = real
  }
}

const seeded = (seed: Parameters<typeof seedPage>[0]) => async () => {
  await seedPage(seed)
  const allow = locationNotAllowed()
  const send = sendNothing()
  return () => {
    send()
    allow()
  }
}

const openWidgets = async (canvasElement: HTMLElement) => {
  const canvas = within(canvasElement)
  await userEvent.click(await canvas.findByRole('button', { name: 'Settings' }))
  await userEvent.click(await canvas.findByRole('tab', { name: 'Widgets' }))
  return canvas
}

/** A Clock and a Weather, each in its Slot. */
export const ClockAndWeather: Story = {
  beforeEach: seeded(PAGE_SEEDS.slotsUpdatedClockAndWeather),
  play: async ({ canvasElement }) => {
    await openWidgets(canvasElement)
  },
}

/** The Widget limit, in eight Slots: the list scrolls. */
export const EightWidgets: Story = {
  beforeEach: seeded(PAGE_SEEDS.slotsEightWidgets),
  play: async ({ canvasElement }) => {
    await openWidgets(canvasElement)
  },
}

/** Two Weathers in one Slot, told apart by their places. */
export const TwoWeathers: Story = {
  beforeEach: seeded(PAGE_SEEDS.slotsTwoWeathers),
  play: async ({ canvasElement }) => {
    await openWidgets(canvasElement)
  },
}

/** The Clock's row open to the form its popover has, with the seconds just turned on. */
export const ClockOpen: Story = {
  beforeEach: seeded(PAGE_SEEDS.slotsUpdatedClockAndWeather),
  play: async ({ canvasElement }) => {
    const canvas = await openWidgets(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: /^Clock/ }))
    await userEvent.click(await canvas.findByRole('switch', { name: 'Show seconds' }))
    await expect(
      await canvas.findByRole('button', { expanded: true, name: /With seconds/ }),
    ).toBeTruthy()
  },
}

/** The Weather's row open, the longest form there is. */
export const WeatherOpen: Story = {
  beforeEach: seeded(PAGE_SEEDS.slotsUpdatedClockAndWeather),
  play: async ({ canvasElement }) => {
    const canvas = await openWidgets(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: /^Weather/ }))
  },
}

/** Where the Clock may go: a Slot with no room for it says so, and cannot be chosen. */
export const ChoosingAPosition: Story = {
  beforeEach: seeded(PAGE_SEEDS.addMenuSomeFit),
  globals: { viewport: { isRotated: false, value: 'laptop1366' } },
  play: async ({ canvasElement }) => {
    const canvas = await openWidgets(canvasElement)
    await userEvent.click((await canvas.findAllByRole('button', { name: /^Date/ }))[0]!)
    await userEvent.click(await canvas.findByRole('combobox', { name: 'Position' }))
  },
}

/** What can be added, under the button at the foot of the list. */
export const Adding: Story = {
  beforeEach: seeded(PAGE_SEEDS.slotsUpdatedClockAndWeather),
  play: async ({ canvasElement }) => {
    const canvas = await openWidgets(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Add a widget' }))
  },
}

/** A phone's width: the tabs are across the top, and all four fit. */
export const NarrowWindow: Story = {
  ...ClockOpen,
  globals: { viewport: { isRotated: false, value: 'phone390' } },
}

/** Nothing on the page. */
export const Empty: Story = {
  beforeEach: seeded(PAGE_SEEDS.slotsEmpty),
  play: async ({ canvasElement }) => {
    await openWidgets(canvasElement)
  },
}

/** A newer version's Layout: it can be looked at, with a Widget this one does not know. */
export const NewerLayout: Story = {
  beforeEach: seeded(PAGE_SEEDS.newerLayout),
  play: async ({ canvasElement }) => {
    const canvas = await openWidgets(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: /^Clock/ }))
  },
}

export const LargeSize: Story = {
  beforeEach: seeded({
    ...PAGE_SEEDS.slotsUpdatedClockAndWeather,
    settings: { ...PAGE_SEEDS.slotsUpdatedClockAndWeather.settings, widgetSize: 1.33 },
  }),
  play: async ({ canvasElement }) => {
    const canvas = await openWidgets(canvasElement)
    await userEvent.click(canvas.getByRole('combobox', { name: 'Size' }))
  },
}
