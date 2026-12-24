import type { Meta, StoryObj } from '@storybook/preact-vite'
import { expect, userEvent, within } from 'storybook/test'

import { App } from '@/entrypoints/newtab/App'
import { COPY } from '@/onboarding/copy'
import { PAGE_SEEDS, seedPage } from '@/test/seed'

// The note about accounts, shown once to someone who updated and is signed out: the real `NEWS`
// entry, drawn by the whole page (`App`) at the Settings button. Storage is seeded and no request
// is made. The words are the owner's.
const meta = {
  beforeEach: () => seedPage(PAGE_SEEDS.accountsNews),
  component: App,
  title: 'Onboarding copy/Accounts note',
} satisfies Meta<typeof App>
export default meta

type Story = StoryObj<typeof meta>

export const Laptop: Story = {
  globals: { viewport: { value: 'laptop1440' } },
}

export const Phone: Story = {
  globals: { viewport: { value: 'phone390' } },
}

/** After "Show me": the settings at Account, with the sign-in form. */
export const SignInForm: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: COPY['news.show-me'] }))
    await expect(await canvas.findByRole('button', { name: 'Send code' })).toBeInTheDocument()
  },
}
