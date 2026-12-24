import type { Meta, StoryObj } from '@storybook/preact-vite'

import { withPage } from '../../../.storybook/withPage'
import { CalendarStory } from './CalendarStory'

const meta = {
  args: { scene: 'reconnect' },
  component: CalendarStory,
  decorators: [withPage],
  title: 'Calendar/Setup/Reconnect',
} satisfies Meta<typeof CalendarStory>
export default meta
type Story = StoryObj<typeof meta>

export const Smallest: Story = { args: { size: 'S' } }
export const Starting: Story = {}
export const Largest: Story = { args: { size: 'L' } }
