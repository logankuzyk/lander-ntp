import type { Meta, StoryObj } from '@storybook/preact-vite'

import { App } from '@/entrypoints/newtab/App'
import { DEFAULT_SETTINGS } from '@/settings/schema'
import { LARGE_SIZE, SMALL_SIZE } from '@/settings/widgetSize'
import { seedPage } from '@/test/seed'

const meta = { component: App, title: 'Quick dial/Setup/ChooseSite' } satisfies Meta<typeof App>
export default meta
type Story = StoryObj<typeof meta>

/** A page with one new Quick dial, which has no site yet. */
const seeded = (size?: number) => () =>
  seedPage({
    layout: {
      v: 2,
      widgets: [
        {
          id: 'quickd01',
          options: {},

          slot: 'bottom-centre',
          type: 'quick-dial',
        },
      ],
    },
    settings: { ...DEFAULT_SETTINGS, widgetSize: size },
  })

export const Smallest: Story = { beforeEach: seeded(SMALL_SIZE) }
export const Starting: Story = { beforeEach: seeded() }
export const Largest: Story = { beforeEach: seeded(LARGE_SIZE) }
