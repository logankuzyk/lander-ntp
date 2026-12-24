import type { Meta, StoryObj } from '@storybook/preact-vite'
import { userEvent, within } from 'storybook/test'

import type { PhotoChoice } from '@/backdrop/photoChoice'
import { DEFAULT_BACKGROUND } from '@/backdrop/storage'
import { type Entitlement, NO_ENTITLEMENT } from '@/billing/shared/entitlement'
import type { OwnPhotos } from '@/photos/own'
import { makeOwnPhotos, OwnPhotosTestProvider } from '@/test/ownPhotos'
import { BillingTestProvider } from '@/test/renderWithBilling'
import { PAGE_SEEDS, seedPage } from '@/test/seed'

import { App } from './App'

const paid: Entitlement = { ...NO_ENTITLEMENT, plan: 'yearly', state: 'active' }

/** The page of someone with own photos, which are the three story photos. */
function Page({ own }: { own: Partial<OwnPhotos> }) {
  return (
    <BillingTestProvider entitlement={paid} signedIn>
      <OwnPhotosTestProvider value={own}>
        <App />
      </OwnPhotosTestProvider>
    </BillingTestProvider>
  )
}

const cycling = (photos: PhotoChoice) => () =>
  seedPage({ ...PAGE_SEEDS.settledInstall, background: { ...DEFAULT_BACKGROUND, photos } })

const meta = {
  args: { own: { photos: makeOwnPhotos(3) } },
  component: Page,
  title: 'Background',
} satisfies Meta<typeof Page>
export default meta

type Story = StoryObj<typeof meta>

/** With no credit beside the buttons, as an own photo has none. */
export const OwnPhotoShown: Story = { beforeEach: cycling('own') }

/** My photos are chosen and none can be had, as offline on a new device: Lander's show. */
export const OwnPhotoMissing: Story = {
  args: {
    own: {
      bringPhoto: async () => 'offline',
      keepPhotos: async () => [],
      photos: makeOwnPhotos(3),
      storedPhotos: async () => [],
    },
  },
  beforeEach: cycling('own'),
}

/** Which photos cycle, above the tags, which are Lander's alone. */
export const Choice: Story = {
  beforeEach: cycling('both'),
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Settings' }))
  },
}
