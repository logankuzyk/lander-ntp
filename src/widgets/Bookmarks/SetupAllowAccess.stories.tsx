import type { Meta, StoryObj } from '@storybook/preact-vite'
import { expect, userEvent, within } from 'storybook/test'

import { withPage } from '../../../.storybook/withPage'
import { BookmarksStory } from './BookmarksStory'

const meta = {
  args: { cells: { h: 2, w: 2 }, mode: 'allow' },
  component: BookmarksStory,
  decorators: [withPage],
  title: 'Bookmarks/Setup/AllowAccess',
} satisfies Meta<typeof BookmarksStory>
export default meta
type Story = StoryObj<typeof meta>
export const Smallest: Story = { args: { cells: { h: 2, w: 2 }, mode: 'allow' } }
export const Starting: Story = {}
export const Largest: Story = { args: { cells: { h: 4, w: 4 }, mode: 'allow' } }

export const DeniedSmallest: Story = {
  args: { cells: { h: 2, w: 2 }, mode: 'denied' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Bookmarks, Allow access to bookmarks' }),
    )
    const refusal = await canvas.findByText('Access was denied. Press to try again.')
    expect(
      canvas
        .getByRole('button', { name: 'Bookmarks, Allow access to bookmarks' })
        .getAttribute('aria-describedby'),
    ).toBe(refusal.id)
  },
}

export const DeniedStarting: Story = {
  args: { cells: { h: 4, w: 2 }, mode: 'denied' },
  play: DeniedSmallest.play,
}

export const DeniedLargest: Story = {
  args: { cells: { h: 4, w: 4 }, mode: 'denied' },
  play: DeniedSmallest.play,
}
