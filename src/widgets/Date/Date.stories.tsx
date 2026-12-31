import type { Meta, StoryObj } from '@storybook/preact-vite'

import { LARGE_SIZE, SMALL_SIZE } from '@/settings/widgetSize'

import { withBox } from '../../../.storybook/withBox'
import { withPage } from '../../../.storybook/withPage'
import { Date } from './Date'

/** The page's box for a Date, in the middle. */
const BOX = { slot: 'middle-centre', type: 'date' }

/** A Wednesday in September: the longest weekday and the longest month. */
const LONGEST = new globalThis.Date(2026, 8, 30, 12)

// Each look at Medium with what it has to choose; every look at each size is in Matrix. The
// toolbar's Font and Viewport menus have the fonts and windows to look at them in.
const meta = {
  args: {
    format: 'short',
    locale: 'en-US',
    look: 'line',
    showYear: false,
    simulatedToday: LONGEST,
    weekNumbers: false,
    weekStartsOn: 'monday',
  },
  component: Date,
  decorators: [withBox, withPage],
  parameters: { box: BOX },
  title: 'Date/Ready',
} satisfies Meta<typeof Date>
export default meta

type Story = StoryObj<typeof meta>

/** A new Date. */
export const Starting: Story = {}
export const LineLongWithYear: Story = { args: { format: 'long', showYear: true } }

export const LineNotBold: Story = { args: { bold: false } }

export const DayCard: Story = { args: { look: 'card' } }
export const DayCardLongWithYear: Story = {
  args: { format: 'long', look: 'card', showYear: true },
}

export const Week: Story = { args: { look: 'week' } }
export const WeekLong: Story = { args: { format: 'long', look: 'week' } }
export const WeekWithItsNumber: Story = { args: { look: 'week', weekNumbers: true } }

/** The most it has to hold, at the least and the most it may be. */
export const Smallest: Story = {
  args: { format: 'long', look: 'month', showYear: true, weekNumbers: true },
  parameters: { box: { ...BOX, size: SMALL_SIZE } },
}
export const Largest: Story = {
  args: Smallest.args,
  parameters: { box: { ...BOX, size: LARGE_SIZE } },
}

export const MonthNotBold: Story = { args: { bold: false, look: 'month' } }
export const Month: Story = { args: { look: 'month' } }
export const MonthLongWithYear: Story = {
  args: { format: 'long', look: 'month', showYear: true },
}
export const MonthWithWeekNumbers: Story = { args: { look: 'month', weekNumbers: true } }
export const MonthFromSunday: Story = { args: { look: 'month', weekStartsOn: 'sunday' } }

/** August 2026 from Monday, which goes over six weeks: the tallest a month is. */
export const MonthOfSixWeeks: Story = {
  args: { look: 'month', simulatedToday: new globalThis.Date(2026, 7, 1, 12) },
}

/** On the right of the page, where what is narrower than the rest lines up on the right. */
export const DayCardAtTheSide: Story = {
  args: { format: 'long', look: 'card' },
  parameters: { box: { ...BOX, slot: 'top-right' } },
}
export const MonthAtTheSide: Story = {
  args: { format: 'long', look: 'month' },
  parameters: { box: { ...BOX, slot: 'top-right' } },
}
