import type { Meta, StoryObj } from '@storybook/preact-vite'

import { LARGE_SIZE, SMALL_SIZE } from '@/settings/widgetSize'

import { withBox } from '../../../.storybook/withBox'
import { withPage } from '../../../.storybook/withPage'
import { Clock } from './Clock'

/** The page's box for a Clock, in the middle. */
const BOX = { slot: 'middle-centre', type: 'clock' }

// The Clock is judged in its box, at each size and in each of the four fonts (the
// toolbar's Font menu), at 1440 by 900 and 1366 by 768 (the Viewport menu). The box is
// the page's own, so the story draws what the page does at that size.
const meta = {
  args: { hour12: false, showDate: false, showSeconds: false },
  component: Clock,
  decorators: [withBox, withPage],
  parameters: { box: BOX },
  title: 'Clock/Ready',
} satisfies Meta<typeof Clock>
export default meta

type Story = StoryObj<typeof meta>

/** The most it must hold: seconds and the date, at Small. */
export const Smallest: Story = {
  args: { showDate: true, showSeconds: true },
  parameters: { box: { ...BOX, size: SMALL_SIZE } },
}

/** A new Clock: Medium, in the middle. */
export const Starting: Story = {}

/** The biggest a Clock may be, with seconds and the date. */
export const Largest: Story = {
  args: { showDate: true, showSeconds: true },
  parameters: { box: { ...BOX, size: LARGE_SIZE } },
}

// The options, at the size a Clock with them starts at.

export const TwentyFourHour: Story = {}

export const TwelveHour: Story = { args: { hour12: true } }

export const WithTheDate: Story = { args: { showDate: true } }

export const WithSeconds: Story = {
  args: { showSeconds: true },
}
