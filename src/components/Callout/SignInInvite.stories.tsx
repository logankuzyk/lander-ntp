import type { Meta, StoryObj } from '@storybook/preact-vite'

import { App } from '@/entrypoints/newtab/App'
import { PAGE_SEEDS, seedPage } from '@/test/seed'

const meta = {
  beforeEach: () => seedPage(PAGE_SEEDS.signInInvite),
  component: App,
  title: 'Onboarding copy/Sign-in invite',
} satisfies Meta<typeof App>
export default meta

type Story = StoryObj<typeof meta>

export const Laptop: Story = {
  globals: { viewport: { value: 'laptop1440' } },
}

export const Phone: Story = {
  globals: { viewport: { value: 'phone390' } },
}
