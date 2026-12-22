import type { Meta, StoryObj } from '@storybook/preact-vite'

import { Box } from '@/widgetSystem/WidgetBox'

import { withPage } from '../../../.storybook/withPage'
import { Date, type DateLook } from './Date'

const LONGEST = new globalThis.Date(2026, 8, 30, 12)

/** One look of the Date at Small, Medium and Large, with the longest words it has to hold. */
function SizesStack({ look }: { look: DateLook }) {
  return (
    <div style={{ alignItems: 'start', display: 'flex', flexWrap: 'wrap', gap: '3rem' }}>
      {(['S', 'M', 'L'] as const).map((size) => (
        <Box key={size} name="Date" size={size} widget="date">
          <Date
            format="long"
            locale="en-US"
            look={look}
            showYear
            simulatedToday={LONGEST}
            weekNumbers
            weekStartsOn="monday"
          />
        </Box>
      ))}
    </div>
  )
}

const meta = {
  args: { look: 'line' },
  component: SizesStack,
  decorators: [withPage],
  title: 'Date',
} satisfies Meta<typeof SizesStack>
export default meta

type Story = StoryObj<typeof meta>

export const AllSizes: Story = {}
export const AllSizesDayCard: Story = { args: { look: 'card' } }
export const AllSizesWeek: Story = { args: { look: 'week' } }
export const AllSizesMonth: Story = { args: { look: 'month' } }
