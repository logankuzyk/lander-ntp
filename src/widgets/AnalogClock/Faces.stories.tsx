import type { Meta, StoryObj } from '@storybook/preact-vite'

import { withBox } from '../../../.storybook/withBox'
import { withPage } from '../../../.storybook/withPage'
import { AnalogClock } from './AnalogClock'

const meta = {
  component: AnalogClock,
  decorators: [withBox, withPage],
  title: 'Analog clock/Ready/Faces',
} satisfies Meta<typeof AnalogClock>
export default meta
type Story = StoryObj<typeof meta>

const story = (face: 'minimal' | 'numerals' | 'ticks', size?: 'L' | 'S'): Story => ({
  args: { face, showDate: false, showSeconds: true },
  parameters: { box: { size, type: 'analog-clock' } },
})

export const MinimalSmallest: Story = { ...story('minimal', 'S'), name: 'Minimal / Smallest' }
export const MinimalStarting: Story = { ...story('minimal'), name: 'Minimal / Starting' }
export const MinimalLargest: Story = { ...story('minimal', 'L'), name: 'Minimal / Largest' }
export const NumeralsSmallest: Story = { ...story('numerals', 'S'), name: 'Numerals / Smallest' }
export const NumeralsStarting: Story = { ...story('numerals'), name: 'Numerals / Starting' }
export const NumeralsLargest: Story = { ...story('numerals', 'L'), name: 'Numerals / Largest' }
