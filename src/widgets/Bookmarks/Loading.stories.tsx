import type { Meta, StoryObj } from '@storybook/preact-vite'

import { withPage } from '../../../.storybook/withPage'
import { BookmarksStory } from './BookmarksStory'

const meta = {
  args: { mode: 'loading' },
  component: BookmarksStory,
  decorators: [withPage],
  title: 'Bookmarks/Loading',
} satisfies Meta<typeof BookmarksStory>
export default meta
type Story = StoryObj<typeof meta>
export const Smallest: Story = { args: { mode: 'loading', size: 'S' } }
export const Starting: Story = {}
export const Largest: Story = { args: { mode: 'loading', size: 'L' } }
