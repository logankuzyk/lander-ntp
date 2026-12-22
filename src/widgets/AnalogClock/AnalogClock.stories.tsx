import type { Meta, StoryObj } from '@storybook/preact-vite'

import { withBox } from '../../../.storybook/withBox'
import { withPage } from '../../../.storybook/withPage'
import { AnalogClock } from './AnalogClock'

/** The page's box for an Analog clock, in the middle. */
const BOX = { type: 'analog-clock' }

const meta = {
  args: { face: 'minimal', showDate: false, showSeconds: true },
  component: AnalogClock,
  decorators: [withBox, withPage],
  parameters: { box: BOX },
  title: 'Analog clock/Ready',
} satisfies Meta<typeof AnalogClock>
export default meta

type Story = StoryObj<typeof meta>

/** A new Analog clock has the Minimal face and the Seconds hand on. */
export const Starting: Story = {}

/** The smallest Analog clock may be. */
export const Smallest: Story = { parameters: { box: { ...BOX, size: 'S' } } }

/** The largest Analog clock may be. */
export const Largest: Story = { parameters: { box: { ...BOX, size: 'L' } } }

/** The crowded combination at the smallest size. */
export const EverythingOn: Story = {
  args: { face: 'numerals', showDate: true, showSeconds: true },
  parameters: { box: { ...BOX, size: 'S' } },
}

/** The seconds-hand tick has no animation under reduced motion. */
export const ReducedMotion: Story = {
  globals: { reducedMotion: 'reduce' },
}
