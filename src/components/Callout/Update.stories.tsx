import type { Meta, StoryObj } from '@storybook/preact-vite'
import { expect, userEvent, within } from 'storybook/test'

import { App } from '@/entrypoints/newtab/App'
import { COPY } from '@/onboarding/copy'
import { PAGE_SEEDS, seedPage } from '@/test/seed'

// The one note for 0.3.0 and its walk, stop by stop, as someone who had 0.2.3 meets them.
const meta = {
  component: App,
  title: 'Onboarding copy/Update walk',
} satisfies Meta<typeof App>
export default meta

type Story = StoryObj<typeof meta>

const seeded = (seed: Parameters<typeof seedPage>[0]) => async () => {
  await seedPage(seed)
  const realFetch = globalThis.fetch
  globalThis.fetch = () => new Promise<Response>(() => {})
  return () => {
    globalThis.fetch = realFetch
  }
}
const updated = seeded(PAGE_SEEDS.layoutNewsClockOnly)

/** Starts the walk and presses Next until the stop with this title. */
async function walkTo(canvasElement: HTMLElement, title: string) {
  const canvas = within(canvasElement)
  await userEvent.click(await canvas.findByRole('button', { name: COPY['news.show-me'] }))
  for (const stop of [
    COPY['tour-edit.title'],
    COPY['news-photo-details.title'],
    COPY['news-widgets-add.title'],
    COPY['news-photo-heart.title'],
    COPY['news-background.title'],
  ]) {
    // By its heading: the photo's details are titled as their stop is.
    await canvas.findByText(stop, { selector: 'strong' })
    if (stop === title) break
    await userEvent.click(canvas.getByRole('button', { name: COPY['tour.next'] }))
  }
  return canvas
}

/** The first stop, at Edit, where the note was (see UpdateNote). */
export const Edit: Story = {
  beforeEach: updated,
  play: async ({ canvasElement }) => {
    await walkTo(canvasElement, COPY['tour-edit.title'])
  },
}

/** Photo details open quietly behind the second. */
export const PhotoDetails: Story = {
  beforeEach: updated,
  play: async ({ canvasElement }) => {
    const canvas = await walkTo(canvasElement, COPY['news-photo-details.title'])
    await expect(await canvas.findByRole('dialog', { name: 'Photo details' })).toBeInTheDocument()
  },
}

/** The Add menu open on the third, with the four new Widgets marked New. */
export const WidgetsInAdd: Story = {
  beforeEach: updated,
  play: async ({ canvasElement }) => {
    const canvas = await walkTo(canvasElement, COPY['news-widgets-add.title'])
    await expect(await canvas.findByRole('menu', { name: 'Add a widget' })).toBeInTheDocument()
  },
}

/** The same stop at the Widget limit: Add still opens and explains why every Widget is unavailable. */
export const WidgetsAtLimit: Story = {
  beforeEach: seeded({
    ...PAGE_SEEDS.addMenuAtLimit,
    onboarding: { dismissed: [], welcomed: true },
  }),
  play: async ({ canvasElement }) => {
    const canvas = await walkTo(canvasElement, COPY['news-widgets-add.title'])
    await expect(
      await canvas.findByText("That's all 8 widgets. Remove one to add another."),
    ).toBeInTheDocument()
  },
}

/** Photo details open again on the fourth, with the favourite heart marked New. */
export const Heart: Story = {
  beforeEach: updated,
  play: async ({ canvasElement }) => {
    const canvas = await walkTo(canvasElement, COPY['news-photo-heart.title'])
    await expect(await canvas.findByRole('button', { name: 'Favourite' })).toBeInTheDocument()
  },
}

/** The Background tab open on the last. */
export const Background: Story = {
  beforeEach: updated,
  play: async ({ canvasElement }) => {
    const canvas = await walkTo(canvasElement, COPY['news-background.title'])
    await expect(await canvas.findByRole('tab', { name: /Background/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  },
}
