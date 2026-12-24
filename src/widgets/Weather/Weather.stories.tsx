import type { Meta, StoryObj } from '@storybook/preact-vite'

import { DEFAULT_SETTINGS, WEATHER_FIELDS } from '@/settings/schema'
import { LARGE_SIZE, SMALL_SIZE } from '@/settings/widgetSize'
import { makePlace, makeWeather } from '@/test/fixtures'

import { withBox } from '../../../.storybook/withBox'
import { withPage } from '../../../.storybook/withPage'
import { Weather } from './Weather'

/** Where an update puts a Weather. */
const BOX = { slot: 'top-right', type: 'weather' }

const fieldsWhere = (shown: boolean) => WEATHER_FIELDS.map((id) => ({ id, shown }))

const meta = {
  args: {
    // The lines a new Weather has on: the high and low.
    fields: DEFAULT_SETTINGS.weather.fields,
    hour12: false,
    place: makePlace().name,
    weather: makeWeather(),
  },
  component: Weather,
  decorators: [withBox, withPage],
  // The Weather is judged in its box, at each size and in each of the
  // four fonts (the toolbar's Font menu), at 1440 by 900 and 1366 by 768 (the Viewport menu). The
  // box is the page's, in the top right Slot where an update puts a Weather.
  parameters: { box: BOX },
  title: 'Weather/Ready',
} satisfies Meta<typeof Weather>
export default meta

type Story = StoryObj<typeof meta>

/** The smallest a Weather may be, with the line a new one has on. */
export const Smallest: Story = { parameters: { box: { ...BOX, size: SMALL_SIZE } } }

/** A new Weather. */
export const Starting: Story = {}

/** The largest a Weather may be. */
export const Largest: Story = { parameters: { box: { ...BOX, size: LARGE_SIZE } } }

/** Every line on, at Small. */
export const SmallestAllLines: Story = {
  args: { fields: fieldsWhere(true) },
  parameters: {
    box: { ...BOX, size: SMALL_SIZE },
  },
}

/** Every line on, in the order they are listed in. */
export const StartingAllLines: Story = {
  args: { fields: fieldsWhere(true) },
  parameters: {
    box: BOX,
  },
}

/** Every line on, at Large. */
export const LargestAllLines: Story = {
  args: { fields: fieldsWhere(true) },
  parameters: { box: { ...BOX, size: LARGE_SIZE } },
}

/** The temperature and its icon alone: every optional line hidden. */
export const TemperatureOnly: Story = { args: { fields: fieldsWhere(false) } }

/** A longer place and a longer condition, the widest the lines get. */
export const LongestLines: Story = {
  args: {
    fields: fieldsWhere(true),
    place: 'Saint-Jean-sur-Richelieu',
    weather: makeWeather({ code: 96, feelsLike: -12.2, temperature: -12.4 }),
  },
  parameters: {
    box: { ...BOX, size: SMALL_SIZE },
  },
}

/** A different icon, for snow after dark. */
export const SnowAtNight: Story = {
  args: {
    weather: makeWeather({
      code: 73,
      feelsLike: -7.1,
      high: 0.4,
      isDay: false,
      low: -4.6,
      temperature: -3.2,
    }),
  },
}
