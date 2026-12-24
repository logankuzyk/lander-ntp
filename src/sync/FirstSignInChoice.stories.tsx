import type { Meta, StoryObj } from '@storybook/preact-vite'
import { userEvent, within } from 'storybook/test'

import { App } from '@/entrypoints/newtab/App'
import { PAGE_SEEDS, seedPage, stubAccount } from '@/test/seed'

import { SYNC_LAYOUT } from './shapes/fixtures'

// The whole page, just signed in to an account that holds another one. The account is answered in
// memory. The seeds are in PAGE_SEEDS, where src/test/seed.test.tsx checks each draws the question.
const meta = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.twoPages)
    return stubAccount({ email: PAGE_SEEDS.twoPages.account, layout: SYNC_LAYOUT })
  },
  component: App,
  title: 'Account/First sign-in choice',
} satisfies Meta<typeof App>
export default meta

type Story = StoryObj<typeof meta>

/** The question is over the page, with the settings closed, until it is answered. */
export const OverThePage: Story = {}

const focused = (name: string): Story => ({
  play: async ({ canvasElement }) => {
    const button = await within(canvasElement).findByRole('button', { name })
    button.focus()
    // As the keyboard would leave it, so that the ring shows.
    await userEvent.keyboard('{Shift}')
  },
})

export const UseYourAccountsFocused: Story = focused("Use your account's page")

export const KeepThisBrowsersFocused: Story = focused("Keep this browser's")

/** Beside the settings, as it is just after signing in, with an email that has to break. */
export const LongEmail: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.twoPagesLongEmail)
    return stubAccount({ email: PAGE_SEEDS.twoPagesLongEmail.account, layout: SYNC_LAYOUT })
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Settings' }))
    await userEvent.click(await canvas.findByRole('tab', { name: 'Account' }))
  },
}
