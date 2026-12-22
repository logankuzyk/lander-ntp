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
  args: { mode: 'ready' },
  render: () => (
    <div style={{ alignItems: 'center', display: 'flex', gap: '2rem' }}>
      {(['S', 'M', 'L'] as const).map((size) => (
        <BookmarksStory key={size} mode="ready" size={size} />
      ))}
    </div>
  ),
}
