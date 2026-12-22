import type { Meta, StoryObj } from '@storybook/preact-vite'

import type { Slot } from '@/layout/slots'
import { Box } from '@/widgetSystem/WidgetBox'

import { withPage } from '../../../.storybook/withPage'
import { Clock } from './Clock'

/**
 * A Clock at Small, Medium and Large, with seconds and the date on, the most it has to hold: in the
 * middle Slot, and in one at the side, where it is half as big. Use the toolbar's Viewport and Font
 * menus to see it at each window and in each font.
 */
function SizesStack({ slot }: { slot: Slot }) {
  return (
    <div style={{ alignSelf: 'start', display: 'grid', gap: '1.5rem', padding: '1rem 0' }}>
      {(['S', 'M', 'L'] as const).map((size) => (
        <Box key={size} name="Clock" size={size} slot={slot} widget="clock">
          <Clock hour12={false} showDate showSeconds />
        </Box>
      ))}
    </div>
  )
}

const meta = {
  args: { slot: 'middle-centre' },
  component: SizesStack,
  decorators: [withPage],
  title: 'Clock',
} satisfies Meta<typeof SizesStack>
export default meta

type Story = StoryObj<typeof meta>

export const AllSizes: Story = {}

export const AllSizesAtTheSide: Story = { args: { slot: 'top-right' } }
