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

/** Fewer than a column. */
export const Three: Story = { args: { count: 3, mode: 'ready' } }
/** A column, exactly. */
export const Eight: Story = { args: { count: 8, mode: 'ready' } }
export const Sixteen: Story = { args: { atMost: '16', count: 16, mode: 'ready' } }
/** As many columns as it takes. */
export const AllForty: Story = { args: { atMost: 'all', count: 40, mode: 'ready' } }

export const NoFolderName: Story = { args: { mode: 'ready', showFolderName: false } }
export const Empty: Story = { args: { mode: 'empty' } }

/** On the right, the words end at the icons, which line up on the outside. */
export const AtTheRight: Story = {
  args: { atMost: '16', mode: 'ready', slot: 'top-right' },
}
export const InTheMiddle: Story = { args: { mode: 'ready', slot: 'top-centre' } }
