import type { Meta, StoryObj } from '@storybook/preact-vite'

import { WEATHER_FIELDS } from '@/settings/schema'
import { makePlace, makeWeather } from '@/test/fixtures'
import { Box } from '@/widgetSystem/WidgetBox'

import { withPage } from '../../../.storybook/withPage'
import { Weather } from './Weather'

/**
 * A Weather at Small, Medium and Large, with every line on, the most it has to hold. Use the
 * toolbar's Viewport and Font menus to see it at each window and in each font.
 */
function SizesStack() {
  return (
    <div style={{ alignSelf: 'start', display: 'grid', gap: '1.5rem', padding: '1rem 0' }}>
      {(['S', 'M', 'L'] as const).map((size) => (
        <Box key={size} name="Weather" size={size} widget="weather">
          <Weather
            fields={WEATHER_FIELDS.map((id) => ({ id, shown: true }))}
            hour12={false}
            place={makePlace().name}
            weather={makeWeather()}
          />
        </Box>
      ))}
    </div>
  )
}

const meta = {
  component: SizesStack,
  decorators: [withPage],
  title: 'Weather',
} satisfies Meta<typeof SizesStack>
export default meta

type Story = StoryObj<typeof meta>

export const AllSizes: Story = {}
