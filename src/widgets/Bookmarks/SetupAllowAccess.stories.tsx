import type { Meta, StoryObj } from '@storybook/preact-vite'
import { expect, userEvent, within } from 'storybook/test'

import { LARGE_SIZE, SMALL_SIZE } from '@/settings/widgetSize'

import { withPage } from '../../../.storybook/withPage'
import { BookmarksStory } from './BookmarksStory'

const meta = {
  args: { mode: 'allow' },
  component: BookmarksStory,
  decorators: [withPage],
  title: 'Bookmarks/Setup/AllowAccess',
} satisfies Meta<typeof BookmarksStory>
export default meta
type Story = StoryObj<typeof meta>
export const Smallest: Story = { args: { mode: 'allow', size: SMALL_SIZE } }
export const Starting: Story = {}
export const Largest: Story = { args: { mode: 'allow', size: LARGE_SIZE } }

export const DeniedSmallest: Story = {
  args: { mode: 'denied', size: SMALL_SIZE },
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
  args: { mode: 'denied' },
  play: DeniedSmallest.play,
}

export const DeniedLargest: Story = {
  args: { mode: 'denied', size: LARGE_SIZE },
  play: DeniedSmallest.play,
}
