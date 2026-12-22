import type { Meta, StoryObj } from '@storybook/preact-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { PAGE_SEEDS, seedPage } from '@/test/seed'

import { holdDrag } from '../../../.storybook/holdDrag'
import { App } from './App'

const meta = { component: App, title: 'Page/EveryWidget' } satisfies Meta<typeof App>
export default meta

type Story = StoryObj<typeof meta>

const page = (seed: (typeof PAGE_SEEDS)['everyWidgetOnPhoto']): Story => ({
  beforeEach: () => seedPage(seed),
})

/** Every Widget over a photo; switch between the two desktop windows in Viewport. */
export const OnPhoto: Story = page(PAGE_SEEDS.everyWidgetOnPhoto)

/** Every Widget over a dark colour, where the page uses light ink. */
export const OnDarkColour: Story = page(PAGE_SEEDS.everyWidgetOnDarkColour)

/** Every Widget over a light colour, where the page uses dark ink. */
export const OnLightColour: Story = page(PAGE_SEEDS.everyWidgetOnLightColour)

/** Every Widget in Edit mode over a light colour, including the frames. */
export const EditingOnLightColour: Story = {
  ...page(PAGE_SEEDS.everyWidgetEditingOnLightColour),
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Edit' }))
  },
}

/** The Clock held over the top left on a light colour: the nine areas, and the ones that are full. */
export const DraggingOnLightColour: Story = {
  ...page(PAGE_SEEDS.everyWidgetEditingOnLightColour),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Edit' }))
    await holdDrag(await canvas.findByRole('group', { name: 'Clock' }), [0.2, 0.5])
    await waitFor(() =>
      expect(canvasElement.querySelectorAll('.slots__area')[3]).toHaveAttribute(
        'data-target',
        'true',
      ),
    )
  },
}

/** Every Widget in a window too short for them even at the smallest scale: the page scrolls. */
export const AtTheSmallestScale: Story = {
  ...page(PAGE_SEEDS.everyWidgetAtTheLimit),
  globals: { viewport: { isRotated: false, value: 'short1366' } },
}

/** Every Widget type at the Widget limit, on a phone. */
export const AtTheLimit: Story = {
  ...page(PAGE_SEEDS.everyWidgetAtTheLimit),
  globals: { viewport: { isRotated: false, value: 'phone390x780' } },
}
