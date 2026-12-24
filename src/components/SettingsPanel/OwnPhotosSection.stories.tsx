import type { Meta, StoryObj } from '@storybook/preact-vite'

import { type Entitlement, NO_ENTITLEMENT } from '@/billing/shared/entitlement'
import { PAID } from '@/billing/shared/plans'
import type { UploadError } from '@/photos/own'
import type { OwnPhotos } from '@/photos/own/context'
import { STORY_PHOTOS } from '@/test/fixtures'
import { makeOwnPhotos, OwnPhotosTestProvider } from '@/test/ownPhotos'
import { type BillingFixture, BillingTestProvider } from '@/test/renderWithBilling'
import { seedPage } from '@/test/seed'

import { withPage } from '../../../.storybook/withPage'
import { SettingsPanel } from './SettingsPanel'
import settingsMeta from './SettingsPanel.stories'

const paid: Entitlement = { ...NO_ENTITLEMENT, plan: 'yearly', state: 'active' }
const ended: Entitlement = { ...paid, endedAt: '2027-01-03T12:00:00.000Z', state: 'ended' }

const REASONS: Record<UploadError, string> = {
  blocked: 'harbour.jpg',
  broken: 'half-copied.jpg',
  busy: 'cabin.webp',
  heic: 'IMG_2041.HEIC',
  network: 'ferry.png',
  'not-paid': 'garden.jpg',
  'storage-full': 'lake.jpg',
  'too-heavy': 'panorama.avif',
  'too-large': 'a-very-long-name-that-a-camera-or-a-person-gave-this-scan-of-an-old-print.png',
  'too-many-photos': 'hundred-and-first.jpg',
  'too-many-pixels': 'mosaic.jpg',
  'too-many-tries': 'one-more.jpg',
  unavailable: 'snow.jpg',
  'unsupported-format': 'holiday.gif',
}

type Props = { billing: BillingFixture; own: Partial<OwnPhotos> }

/** The whole Background section, as the page draws it for this account. */
function Scene({ billing, own }: Props) {
  return (
    <BillingTestProvider {...billing}>
      <OwnPhotosTestProvider value={own}>
        <SettingsPanel
          currentId={null}
          onChange={() => {}}
          onClose={() => {}}
          photos={STORY_PHOTOS}
          settings={settingsMeta.args.settings}
        />
      </OwnPhotosTestProvider>
    </BillingTestProvider>
  )
}

const meta = {
  args: { billing: { entitlement: paid, signedIn: true }, own: { photos: [] } },
  beforeEach: async () => {
    await seedPage({})
  },
  component: Scene,
  decorators: [withPage],
  title: 'Background',
} satisfies Meta<typeof Scene>
export default meta

type Story = StoryObj<typeof meta>

export const OwnPhotosEmpty: Story = {}

export const Uploading: Story = {
  args: {
    own: {
      photos: makeOwnPhotos(4),
      uploading: { name: 'evening-at-the-lake.jpg', number: 2, total: 5 },
    },
  },
}

export const List: Story = { args: { own: { photos: makeOwnPhotos(12) } } }

export const Full: Story = { args: { own: { photos: makeOwnPhotos(PAID.photos) } } }

/** Lander Plus is on offer again. With the Offer closed the button is not there. */
export const Lapsed: Story = {
  args: {
    billing: { entitlement: ended, offer: true, signedIn: true },
    own: { photos: makeOwnPhotos(5) },
  },
}

export const OfferOpen: Story = { args: { billing: { offer: true }, own: {} } }

/** Every reason there is, and a photo that could not be deleted. */
export const Failed: Story = {
  args: {
    own: {
      deleteFailed: true,
      failed: Object.entries(REASONS).map(([reason, name], id) => ({
        id,
        name,
        reason: reason as UploadError,
      })),
      photos: makeOwnPhotos(3),
    },
  },
}
