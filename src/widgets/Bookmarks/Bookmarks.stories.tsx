import type { Meta, StoryObj } from '@storybook/preact-vite'

import { withPage } from '../../../.storybook/withPage'
import { BookmarksStory } from './BookmarksStory'

const meta = {
  args: { mode: 'ready' },
  component: BookmarksStory,
  decorators: [withPage],
  title: 'Bookmarks/Ready',
} satisfies Meta<typeof BookmarksStory>
export default meta
type Story = StoryObj<typeof meta>

export const Smallest: Story = { args: { mode: 'ready', size: 'S' } }
export const Starting: Story = {}
export const Largest: Story = { args: { mode: 'ready', size: 'L' } }

export const Overflow: Story = {
  args: { mode: 'ready', showFolderName: false, size: 'S' },
}
export const NoFolderName: Story = {
  args: { mode: 'ready', showFolderName: false, size: 'S' },
}
export const Empty: Story = { args: { mode: 'empty', size: 'S' } }
