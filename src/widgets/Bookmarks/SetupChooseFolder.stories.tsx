import type { Meta, StoryObj } from '@storybook/preact-vite'

import { MAX_SIZE, MIN_SIZE } from '@/settings/widgetSize'

import { withPage } from '../../../.storybook/withPage'
import { BookmarksStory } from './BookmarksStory'

const meta = {
  args: { mode: 'choose' },
  component: BookmarksStory,
  decorators: [withPage],
  title: 'Bookmarks/Setup/ChooseFolder',
} satisfies Meta<typeof BookmarksStory>
export default meta
type Story = StoryObj<typeof meta>
export const Smallest: Story = { args: { mode: 'choose', size: MIN_SIZE } }
export const Starting: Story = {}
export const Largest: Story = { args: { mode: 'choose', size: MAX_SIZE } }
