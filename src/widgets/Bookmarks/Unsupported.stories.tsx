import type { Meta, StoryObj } from '@storybook/preact-vite'

import { MAX_SIZE, MIN_SIZE } from '@/settings/widgetSize'

import { withPage } from '../../../.storybook/withPage'
import { BookmarksStory } from './BookmarksStory'

const meta = {
  args: { mode: 'unsupported' },
  component: BookmarksStory,
  decorators: [withPage],
  title: 'Bookmarks/Unsupported',
} satisfies Meta<typeof BookmarksStory>
export default meta
type Story = StoryObj<typeof meta>
export const Smallest: Story = { args: { mode: 'unsupported', size: MIN_SIZE } }
export const Starting: Story = {}
export const Largest: Story = { args: { mode: 'unsupported', size: MAX_SIZE } }
