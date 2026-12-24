import type { Meta, StoryObj } from '@storybook/preact-vite'

import { LARGE_SIZE, SMALL_SIZE } from '@/settings/widgetSize'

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
export const Smallest: Story = { args: { mode: 'loading', size: SMALL_SIZE } }
export const Starting: Story = {}
export const Largest: Story = { args: { mode: 'loading', size: LARGE_SIZE } }
