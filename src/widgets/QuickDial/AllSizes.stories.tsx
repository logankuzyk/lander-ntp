import type { Meta, StoryObj } from '@storybook/preact-vite'

import type { Slot } from '@/layout/slots'
import { ICONS } from '@/test/seed'
import { Box } from '@/widgetSystem/WidgetBox'

import { withPage } from '../../../.storybook/withPage'
import { QuickDial } from './QuickDial'

/** A Quick dial at Small, Medium and Large. */
function Sizes({ slot }: { slot: Slot }) {
  return (
    <div style={{ alignItems: 'center', display: 'flex', gap: '2rem' }}>
      {(['S', 'M', 'L'] as const).map((size) => (
        <Box key={size} name="Quick dial" size={size} slot={slot} widget="quick-dial">
          <QuickDial
            iconUrl={() => ICONS.iconblue}
            label="Example site"
            newTab={false}
            url="https://example.com"
          />
        </Box>
      ))}
    </div>
  )
}

const meta = {
  args: { slot: 'bottom-centre' },
  component: Sizes,
  decorators: [withPage],
  title: 'Quick dial',
} satisfies Meta<typeof Sizes>
export default meta

type Story = StoryObj<typeof meta>

export const AllSizes: Story = {}
export const AllSizesAtTheSide: Story = { args: { slot: 'top-left' } }
