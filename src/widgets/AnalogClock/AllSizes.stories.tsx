import type { Meta, StoryObj } from '@storybook/preact-vite'

import { Box } from '@/widgetSystem/WidgetBox'

import { withPage } from '../../../.storybook/withPage'
import { AnalogClock } from './AnalogClock'

const meta = {
  args: { face: 'minimal', showDate: false, showSeconds: true },
  component: AnalogClock,
  decorators: [withPage],
  title: 'Analog clock',
} satisfies Meta<typeof AnalogClock>
export default meta

type Story = StoryObj<typeof meta>

/** An Analog clock at Small, Medium and Large. */
function Sizes() {
  return (
    <div style={{ alignItems: 'center', display: 'flex', gap: '2rem' }}>
      {(['S', 'M', 'L'] as const).map((size) => (
        <Box key={size} name="Analog clock" size={size} widget="analog-clock">
          <AnalogClock face="minimal" showDate={false} showSeconds />
        </Box>
      ))}
    </div>
  )
}

export const AllSizes: Story = {
  args: { face: 'minimal', showDate: false, showSeconds: true },
  render: () => <Sizes />,
}
