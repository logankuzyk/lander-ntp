import type { Meta, StoryObj } from '@storybook/preact-vite'
import { expect, waitFor } from 'storybook/test'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { NO_ENTITLEMENT } from '@/billing/shared/entitlement'
import { App } from '@/entrypoints/newtab/App'
import { onboardingItem } from '@/onboarding/storage'
import { makePlace, makeWeather } from '@/test/fixtures'
import { BillingTestProvider } from '@/test/renderWithBilling'
import { PAGE_SEEDS, seedPage, seedReading } from '@/test/seed'
import { weatherSource } from '@/weather/weatherSource'
import { effectiveUnit } from '@/widgets/Weather/units'

import { addFromMenu, openAddMenu, startEditing } from '../../../.storybook/startEditing'

// The whole page in edit mode with the Add menu open, as a person gets there: the Edit button,
// then Add. Storage is seeded and no request is made. They fill the window; the toolbar's
// Viewport menu has 1440 by 900 and 1366 by 768, and a narrow one is a custom size.
const meta = {
  component: App,
  title: 'AddMenu',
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

/** A new install (the Clock alone, in the middle): the menu above Add shows each available Widget. */
export const Open: Story = {
  beforeEach: () => seedPage(PAGE_SEEDS.addMenuOpen),
  play: async ({ canvasElement }) => {
    const canvas = await startEditing(canvasElement)
    await openAddMenu(canvas)
  },
}

/** A previously seen page with the unseen Clock and Weather marks on its Add choices. */
export const NewWidgetMarked: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.addMenuOpen)
    await onboardingItem.setValue({ dismissed: [], welcomed: true })
  },
  play: async ({ canvasElement }) => {
    const canvas = await startEditing(canvasElement)
    await openAddMenu(canvas)
  },
}

/** No Slot has room, so no item can be picked: each says why, and can still be reached. */
export const NoRoom: Story = {
  beforeEach: () => seedPage(PAGE_SEEDS.addMenuNoRoom),
  globals: { viewport: { isRotated: false, value: 'short1366' } },
  play: async ({ canvasElement }) => {
    const canvas = await startEditing(canvasElement)
    await openAddMenu(canvas)
  },
}

/** Room for the smaller Widgets and none for the Bookmarks, which say so. */
export const SomeFit: Story = {
  beforeEach: () => seedPage(PAGE_SEEDS.addMenuSomeFit),
  globals: { viewport: { isRotated: false, value: 'laptop1366' } },
  play: async ({ canvasElement }) => {
    const canvas = await startEditing(canvasElement)
    await openAddMenu(canvas)
  },
}

/**
 * Eight Widgets, the Widget limit, with room left: the menu opens, and every item is
 * unavailable, with the line beside its title saying why. No count is shown before this.
 */
export const AtLimit: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.addMenuAtLimit)
    return sendNothing()
  },
  play: async ({ canvasElement }) => {
    const canvas = await startEditing(canvasElement)
    await openAddMenu(canvas)
  },
}

/**
 * A stored Layout of nine, one over the limit, loads and draws whole; its menu says the same
 * until enough are removed.
 */
export const OverLimit: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.slotsNineWidgets)
    return sendNothing()
  },
  play: async ({ canvasElement }) => {
    const canvas = await startEditing(canvasElement)
    await openAddMenu(canvas)
  },
}

/**
 * An update that had the Weather off but set up for Victoria: picking Weather from the menu adds
 * one that starts from those kept options, so it shows Victoria's forecast and not a setup button.
 */
export const WaitingOptions: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.addMenuWaitingOptions)
    return sendNothing()
  },
  play: async ({ canvasElement }) => {
    const canvas = await startEditing(canvasElement)
    await openAddMenu(canvas)
    // The page forgets the reading when it sees no Weather uses it; once it has, a person would
    // wait for the forecast, and a story makes no request, so the reading is put back.
    await waitFor(async () => expect(await weatherSource.cache.keys()).toEqual([]))
    await seedReading(
      makePlace(),
      effectiveUnit('automatic', makePlace()),
      makeWeather({ temperature: 13.4 }),
    )
    await addFromMenu(canvas, 'Weather')
    await waitFor(() =>
      expect(canvas.getByRole('region', { name: 'Weather' }).textContent).toContain('13°'),
    )
  },
}

/**
 * A new install adds a Weather: it lands next to the Clock with its setup button, the frame has
 * focus, and nothing opens by itself.
 */
export const AddedWeather: Story = {
  beforeEach: () => seedPage(PAGE_SEEDS.addMenuOpen),
  play: async ({ canvasElement }) => {
    const canvas = await startEditing(canvasElement)
    await openAddMenu(canvas)
    await addFromMenu(canvas, 'Weather')
  },
}

/** An update with the Clock and the Weather off: an empty page, and a Clock added from the menu. */
export const EmptyPage: Story = {
  beforeEach: () => seedPage(PAGE_SEEDS.slotsEmpty),
  play: async ({ canvasElement }) => {
    const canvas = await startEditing(canvasElement)
    await openAddMenu(canvas)
    await addFromMenu(canvas, 'Clock')
  },
}

/** A newer Layout: every Add choice is unavailable with the update note. */
export const NewerLayout: Story = {
  beforeEach: () => seedPage(PAGE_SEEDS.newerLayout),
  play: async ({ canvasElement }) => {
    const canvas = await startEditing(canvasElement)
    await openAddMenu(canvas)
  },
}

/** The Bookmarks choice explains when the browser does not support the optional API. */
export const BookmarksUnsupported: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.addMenuOpen)
    const { contains } = fakeBrowser.permissions
    fakeBrowser.permissions.contains = undefined as never
    return () => {
      fakeBrowser.permissions.contains = contains
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = await startEditing(canvasElement)
    await openAddMenu(canvas)
  },
}

const openMenu: Story['play'] = async ({ canvasElement }) => {
  const canvas = await startEditing(canvasElement)
  await openAddMenu(canvas)
}

/** The limit for a free account while Lander Plus is on offer: the same line, and Upgrade. */
export const AtLimitOfferOpen: Story = {
  beforeEach: AtLimit.beforeEach,
  decorators: [
    (Page) => (
      <BillingTestProvider offer>
        <Page />
      </BillingTestProvider>
    ),
  ],
  play: openMenu,
}

/** With Lander Plus there is no limit: nine Widgets, and a tenth can be added where it fits. */
export const PaidPastEight: Story = {
  beforeEach: OverLimit.beforeEach,
  decorators: [
    (Page) => (
      <BillingTestProvider
        entitlement={{ ...NO_ENTITLEMENT, plan: 'yearly', state: 'active' }}
        signedIn
      >
        <Page />
      </BillingTestProvider>
    ),
  ],
  play: openMenu,
}

/** The same nine after the plan has ended: they stay, and the line says why no more are added. */
export const Lapsed: Story = {
  beforeEach: OverLimit.beforeEach,
  decorators: [
    (Page) => (
      <BillingTestProvider
        entitlement={{ ...NO_ENTITLEMENT, plan: 'yearly', state: 'ended' }}
        offer
        signedIn
      >
        <Page />
      </BillingTestProvider>
    ),
  ],
  play: openMenu,
}

/** Lander Plus on offer: Google Calendar is there, greyed, with the way to it under the items. */
export const CalendarUnavailable: Story = {
  beforeEach: Open.beforeEach,
  decorators: AtLimitOfferOpen.decorators,
  play: openMenu,
}

/** With Lander Plus it is an item as any other. */
export const CalendarAvailable: Story = {
  beforeEach: Open.beforeEach,
  decorators: PaidPastEight.decorators,
  play: openMenu,
}
