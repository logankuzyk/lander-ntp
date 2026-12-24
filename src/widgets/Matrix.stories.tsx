import type { Meta, StoryObj } from '@storybook/preact-vite'
import type { ComponentChildren } from 'preact'

import type { Slot } from '@/layout/slots'
import { WEATHER_FIELDS } from '@/settings/schema'
import { makePlace, makeWeather } from '@/test/fixtures'
import { ICONS } from '@/test/seed'
import type { WidgetSize } from '@/widgetSystem/definition'
import { Box } from '@/widgetSystem/WidgetBox'

import { withPage } from '../../.storybook/withPage'
import { AnalogClock as AnalogClockView } from './AnalogClock/AnalogClock'
import { BookmarksStory } from './Bookmarks/BookmarksStory'
import { CalendarStory } from './Calendar/CalendarStory'
import { Clock as ClockView } from './Clock/Clock'
import { type DateLook, Date as DateView } from './Date/Date'
import { QuickDial as QuickDialView } from './QuickDial/QuickDial'
import { Weather as WeatherView } from './Weather/Weather'

// Every Widget at every size in each kind of Slot: a side, the middle column, the middle of the page,
// and a side of the middle row. What a Widget looks like is the same in Slots of one kind, so these
// are all there is. Use the toolbar's Viewport and Font menus to see them in each window and font.
const KINDS: readonly Slot[] = ['top-left', 'top-centre', 'middle-centre', 'middle-right']
const SIZES: readonly WidgetSize[] = ['S', 'M', 'L']

type MatrixProps = {
  /** The Widget in its box: at a size, in a Slot. */
  draw: (size: WidgetSize, slot: Slot) => ComponentChildren
}

function Matrix({ draw }: MatrixProps) {
  // `.app` clips what is larger than the window, so the matrix scrolls by itself.
  return (
    <div
      class="matrix"
      style={{
        alignItems: 'center',
        boxSizing: 'border-box',
        columnGap: '3rem',
        display: 'grid',
        gridTemplateColumns: 'repeat(3, max-content)',
        justifyItems: 'center',
        maxHeight: '100vh',
        maxWidth: '100vw',
        overflow: 'auto',
        padding: '2rem',
        rowGap: '3rem',
      }}
    >
      {KINDS.map((slot) => SIZES.map((size) => <div key={size + slot}>{draw(size, slot)}</div>))}
    </div>
  )
}

/** A View in the page's box for its type. */
const boxed =
  (type: string, view: ComponentChildren): MatrixProps['draw'] =>
  (size, slot) => (
    <Box name={type} size={size} slot={slot} widget={type}>
      {view}
    </Box>
  )

/** A Wednesday in September: the longest weekday and the longest month. */
const LONGEST = new globalThis.Date(2026, 8, 30, 12)
const date = (look: DateLook) =>
  boxed(
    'date',
    <DateView
      format={look === 'line' ? 'short' : 'long'}
      locale="en-US"
      look={look}
      showYear
      simulatedToday={LONGEST}
      weekNumbers
      weekStartsOn="monday"
    />,
  )

const meta = {
  component: Matrix,
  decorators: [withPage],
  title: 'Widgets/Matrix',
} satisfies Meta<typeof Matrix>
export default meta

type Story = StoryObj<typeof meta> & { args: MatrixProps }

export const Clock: Story = {
  args: { draw: boxed('clock', <ClockView hour12={false} showDate showSeconds={false} />) },
}
export const AnalogClock: Story = {
  args: { draw: boxed('analog-clock', <AnalogClockView face="numerals" showDate showSeconds />) },
}
export const DateLine: Story = { args: { draw: date('line') } }
export const DateDayCard: Story = { args: { draw: date('card') } }
export const DateWeek: Story = { args: { draw: date('week') } }
export const DateMonth: Story = { args: { draw: date('month') } }
export const Bookmarks: Story = {
  args: { draw: (size, slot) => <BookmarksStory mode="ready" size={size} slot={slot} /> },
}
export const Calendar: Story = {
  args: { draw: (size, slot) => <CalendarStory events="joinable" size={size} slot={slot} /> },
}
export const Weather: Story = {
  args: {
    draw: boxed(
      'weather',
      <WeatherView
        fields={WEATHER_FIELDS.map((id) => ({ id, shown: true }))}
        hour12={false}
        place={makePlace().name}
        weather={makeWeather()}
      />,
    ),
  },
}
export const QuickDial: Story = {
  args: {
    draw: boxed(
      'quick-dial',
      <QuickDialView
        iconUrl={() => ICONS.iconblue}
        label="Example site"
        newTab={false}
        url="https://example.com"
      />,
    ),
  },
}
