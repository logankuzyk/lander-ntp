import type { Meta, StoryObj } from '@storybook/preact-vite'

import { withPage } from '../../../.storybook/withPage'
import { BookmarksStory } from './BookmarksStory'

const meta = {
  args: { mode: 'failed' },
  component: BookmarksStory,
  decorators: [withPage],
  title: 'Bookmarks/Failed',
} satisfies Meta<typeof BookmarksStory>
export default meta
type Story = StoryObj<typeof meta>
export const Smallest: Story = { args: { mode: 'failed', size: 'S' } }
export const Starting: Story = {}
export const Largest: Story = { args: { mode: 'failed', size: 'L' } }
