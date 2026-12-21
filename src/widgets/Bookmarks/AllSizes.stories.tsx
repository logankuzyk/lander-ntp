import type { Meta, StoryObj } from '@storybook/preact-vite'

import { withPage } from '../../../.storybook/withPage'
import { BookmarksStory } from './BookmarksStory'

const meta = {
  component: BookmarksStory,
  decorators: [withPage],
  title: 'Bookmarks',
} satisfies Meta<typeof BookmarksStory>
export default meta
type Story = StoryObj<typeof meta>

export const AllSizes: Story = {
  args: { cells: { h: 4, w: 2 }, mode: 'ready' },
  render: () => (
    <div style={{ alignItems: 'center', display: 'flex', gap: '2rem' }}>
      {[
        { h: 2, w: 2 },
        { h: 4, w: 2 },
        { h: 4, w: 4 },
      ].map((cells, index) => (
        <BookmarksStory cells={cells} key={index} mode="ready" />
      ))}
    </div>
  ),
}
