import type { Meta, StoryObj } from '@storybook/preact-vite'
import { expect, userEvent, within } from 'storybook/test'

import { App } from '@/entrypoints/newtab/App'

import { Starting } from './Setup.stories'

const meta = { component: App, title: 'Quick dial/Setup/OpenAtSite' } satisfies Meta<typeof App>
export default meta
type Story = StoryObj<typeof meta>

/** The setup button opens the options at the site, ready to type. */
export const OpenAtSite: Story = {
  beforeEach: Starting.beforeEach,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Quick dial, Choose a site' }))
    await expect(await canvas.findByRole('textbox', { name: 'Site' })).toHaveFocus()
  },
}
