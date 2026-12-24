import type { Meta, StoryObj } from '@storybook/preact-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { App } from '@/entrypoints/newtab/App'
import { COPY } from '@/onboarding/copy'
import { PAGE_SEEDS, seedPage } from '@/test/seed'

import { asFirefox } from '../../../.storybook/browserStubs'
import { takeTour } from '../../../.storybook/takeTour'

// The guided tour a new install is offered by the welcome, each stop as a person reaches it: the
// whole page (`App`) over a seeded new install, the welcome answered with "Show me around" and
// Next pressed until the stop. The tour is page state, so storage only holds the install. Nothing
// is fetched. They fill the window; the toolbar's Viewport menu has 1440 by 900, 1366 by 768 and
// a phone's 390 by 800. The words are placeholders the owner writes in src/onboarding/copy.ts.
const meta = {
  component: App,
  title: 'Onboarding copy/New install',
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

/** A new install on its defaults, the Clock alone, before the welcome is answered. */
const newInstall = async () => {
  await seedPage(PAGE_SEEDS.newInstall)
  return sendNothing()
}

/** The welcome: "Show me around" starts the tour, Close does not. */
export const Welcome: Story = {
  beforeEach: newInstall,
  globals: { viewport: { value: 'laptop1440' } },
}

export const WelcomePhone: Story = {
  beforeEach: newInstall,
  globals: { viewport: { value: 'phone390' } },
}

/**
 * Stop 1 of 4: beside the Edit button, with the page not yet in edit mode. In Chrome, as here, it
 * ends with how to hide the bar Chrome can draw under the page.
 */
export const Edit: Story = {
  beforeEach: newInstall,
  play: async ({ canvasElement }) => {
    await takeTour(canvasElement)
  },
}

/** The same stop in Firefox, which has no such bar to say anything about. */
export const EditInFirefox: Story = {
  beforeEach: async () => {
    const chromeAgain = asFirefox({ consented: true })
    const fetchAgain = await newInstall()
    return () => {
      fetchAgain()
      chromeAgain()
    }
  },
  play: Edit.play,
}

/**
 * Stop 2: the Add menu has opened by itself and the note is beside it, level with its first
 * item. Focus is still on the note's Next button, not in the menu.
 */
export const AddStop: Story = {
  beforeEach: newInstall,
  play: async ({ canvasElement }) => {
    const canvas = await takeTour(canvasElement, COPY['tour-add.title'])
    await expect(canvas.getByRole('menu', { name: 'Add a widget' })).toBeTruthy()
  },
}

/**
 * Stop 3: Next on Add has left edit mode and opened the settings panel, whose own note
 * carries on the count.
 */
export const BackgroundStop: Story = {
  beforeEach: newInstall,
  play: async ({ canvasElement }) => {
    await takeTour(canvasElement, COPY['tour-photos.title'])
  },
}

/** A widget added at stop 2: the note moves to Done, and the page is the person's meanwhile. */
export const DoneStop: Story = {
  beforeEach: newInstall,
  play: async ({ canvasElement }) => {
    const canvas = await takeTour(canvasElement, COPY['tour-add.title'])
    await userEvent.click(canvas.getByRole('menuitem', { name: 'Weather' }))
    await waitFor(() =>
      expect(canvas.getByRole('note').textContent).toContain(COPY['tour-done.title']),
    )
  },
}

/** Stop 4, the last: the settings have closed, and signing in is offered at their button. */
export const SignInStop: Story = {
  beforeEach: newInstall,
  play: async ({ canvasElement }) => {
    await takeTour(canvasElement, COPY['sign-in-invite.title'])
  },
}

/** The Edit stop stays open behind the warning after a stray page press. */
export const StrayPressAtEdit: Story = {
  beforeEach: newInstall,
  play: async ({ canvasElement }) => {
    await takeTour(canvasElement)
    await userEvent.click(canvasElement)
    const warning = await within(canvasElement).findByRole('dialog', { name: 'Leave the tour?' })
    await userEvent.click(warning)
    await expect(
      within(canvasElement).getByRole('dialog', { name: 'Leave the tour?' }),
    ).toBeTruthy()
    await expect(within(canvasElement).getByText(COPY['tour-edit.title'])).toBeTruthy()
  },
}

/** The Add menu stays open behind the warning after a stray page press. */
export const StrayPressAtAdd: Story = {
  beforeEach: newInstall,
  play: async ({ canvasElement }) => {
    const canvas = await takeTour(canvasElement, COPY['tour-add.title'])
    await userEvent.click(canvasElement)
    const warning = await within(canvasElement).findByRole('dialog', { name: 'Leave the tour?' })
    await userEvent.click(warning)
    await expect(
      within(canvasElement).getByRole('dialog', { name: 'Leave the tour?' }),
    ).toBeTruthy()
    await expect(canvas.getByRole('menu', { name: 'Add a widget' })).toBeTruthy()
  },
}

/** The Settings panel stays open behind the warning on the Background stop. */
export const StrayPressAtBackground: Story = {
  beforeEach: newInstall,
  play: async ({ canvasElement }) => {
    const canvas = await takeTour(canvasElement, COPY['tour-photos.title'])
    await userEvent.click(canvasElement)
    const warning = await within(canvasElement).findByRole('dialog', { name: 'Leave the tour?' })
    await userEvent.click(warning)
    await expect(
      within(canvasElement).getByRole('dialog', { name: 'Leave the tour?' }),
    ).toBeTruthy()
    await expect(canvas.getByRole('dialog', { name: 'Settings' })).toBeTruthy()
    await expect(canvas.getByRole('note').textContent).toContain(COPY['tour-photos.title'])
  },
}

/** The welcome skipped: no tour, and none is offered again. */
export const SkippedWelcome: Story = {
  beforeEach: newInstall,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: COPY['welcome.close'] }))
    await waitFor(() => expect(canvas.queryByRole('dialog')).toBeNull())
    await expect(canvas.queryByRole('note')).toBeNull()
  },
}

/**
 * Dismissed at the Add stop: the note is gone and edit mode is put back, with no settings
 * panel and nothing stored.
 */
export const DismissedMidTour: Story = {
  beforeEach: newInstall,
  play: async ({ canvasElement }) => {
    const canvas = await takeTour(canvasElement, COPY['tour-add.title'])
    await userEvent.click(
      within(canvas.getByRole('note')).getByRole('button', { name: COPY['callout.dismiss'] }),
    )
    await waitFor(() => expect(canvas.queryByRole('note')).toBeNull())
    await expect(canvas.getByRole('button', { name: 'Edit' })).toBeTruthy()
  },
}

/**
 * A Weather waiting for a place, with its setup button on the page: the tour has no stop for it,
 * and the Add stop says it.
 */
export const Setup: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.tourWeatherWaiting)
    return sendNothing()
  },
  play: async ({ canvasElement }) => {
    await takeTour(canvasElement, COPY['tour-add.title'])
  },
}

/** The Clock and a Weather for Victoria: the same stops. */
export const ClockAndWeather: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.tourClockAndWeather)
    return sendNothing()
  },
  play: async ({ canvasElement }) => {
    await takeTour(canvasElement, COPY['tour-add.title'])
  },
}

/** An empty page: the same stops (2 of 4 is Add). */
export const EmptyPage: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.tourEmptyPage)
    return sendNothing()
  },
  play: async ({ canvasElement }) => {
    await takeTour(canvasElement, COPY['tour-add.title'])
  },
}

/**
 * A Layout that a newer version of the page wrote, which this one cannot change: the tour has
 * the Edit stop and the panel's (1 of 3), and the Edit stop says to update.
 */
export const NewerLayout: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.newInstall)
    await fakeBrowser.storage.sync.set({
      layout: {
        v: 3,
        widgets: [
          {
            id: 'clock0aa',
            options: { showDate: false, showSeconds: false },
            slot: 'middle-centre',
            type: 'clock',
          },
        ],
      },
    })
    return sendNothing()
  },
  play: async ({ canvasElement }) => {
    await takeTour(canvasElement)
  },
}
