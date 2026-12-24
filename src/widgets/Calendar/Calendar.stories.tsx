import type { Meta, StoryObj } from '@storybook/preact-vite'

import { withPage } from '../../../.storybook/withPage'
import { CalendarStory } from './CalendarStory'

// It is always 9:00 on Wednesday the 7th of October 2026 here, whatever day it is.
const meta = {
  component: CalendarStory,
  decorators: [withPage],
  title: 'Calendar',
} satisfies Meta<typeof CalendarStory>
export default meta
type Story = StoryObj<typeof meta>

/** Ten of eleven: all day, now, a title that is cut and one there is none of, up to a week away. */
export const ManyEvents: Story = { args: { events: 'many', options: { atMost: '10' } } }
export const ManyEventsAtTheRight: Story = {
  args: { events: 'many', options: { atMost: '10' }, slot: 'middle-right' },
}
export const ManyEventsInTheMiddle: Story = {
  args: { events: 'many', options: { atMost: '10' }, slot: 'top-centre' },
}
/** With am and pm. */
export const TwelveHours: Story = { args: { events: 'many', hour12: true } }
/** One under way, and one that starts in five minutes. */
export const JoinNow: Story = { args: { events: 'joinable' } }
export const TitlesHidden: Story = { args: { events: 'joinable', options: { showTitles: false } } }
export const Empty: Story = { args: { events: 'none' } }
/** The events of the other Google account stay. */
export const OneFailed: Story = { args: { scene: 'oneFailed' } }
/** After a Lapse, with Lander Plus on offer. */
export const Paused: Story = { args: { scene: 'pausedOnOffer' } }
export const Options: Story = { args: { isOpen: true, scene: 'two' } }
export const OptionsOneFailed: Story = { args: { isOpen: true, scene: 'oneFailed' } }
