import type { Meta, StoryObj } from '@storybook/preact-vite'
import { expect, userEvent, within } from 'storybook/test'

import { App } from '@/entrypoints/newtab/App'
import { COPY } from '@/onboarding/copy'
import { onboardingItem } from '@/onboarding/storage'
import { PAGE_SEEDS, seedPage } from '@/test/seed'

const meta = {
  component: App,
  title: 'Onboarding copy/Update note preview',
} satisfies Meta<typeof App>
export default meta

type Story = StoryObj<typeof meta>

/** The Widgets and backgrounds update note, after the earlier Layout note was dismissed. */
export const Note: Story = {
  beforeEach: async () => {
    await seedPage(PAGE_SEEDS.layoutNewsClockOnly)
    await onboardingItem.setValue({ dismissed: ['layout'], welcomed: true })
    const realFetch = globalThis.fetch
    globalThis.fetch = () => new Promise<Response>(() => {})
    return () => {
      globalThis.fetch = realFetch
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText(COPY['news-widgets.title'])).toBeInTheDocument()
    await userEvent.click(await canvas.findByRole('button', { name: COPY['news.show-me'] }))
    await expect(await canvas.findByText(COPY['news-widgets-add.title'])).toBeInTheDocument()
  },
}
