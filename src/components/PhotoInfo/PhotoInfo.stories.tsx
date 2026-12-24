import type { Meta, StoryObj } from '@storybook/preact-vite'
import { fn, userEvent, within } from 'storybook/test'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { favouritesItem } from '@/backdrop/favourites'
import { onboardingItem } from '@/onboarding/storage'
import { useOwnPhotos } from '@/photos/own'
import { toPhoto } from '@/photos/own/toPhoto'
import { makePhoto, STORY_PHOTOS } from '@/test/fixtures'
import { makeOwnPhotos, OwnPhotosTestProvider } from '@/test/ownPhotos'

import { withPage } from '../../../.storybook/withPage'
import { PhotoInfo } from './PhotoInfo'

const meta = {
  args: { onClose: fn(), photo: makePhoto('heart-new') },
  component: PhotoInfo,
  decorators: [withPage],
  title: 'PhotoInfo',
} satisfies Meta<typeof PhotoInfo>
export default meta

type Story = StoryObj<typeof meta>

/** Photo details with its heart's New mark; opening details records the ID once. */
export const HeartNew: Story = {
  beforeEach: async () => {
    await onboardingItem.setValue({ dismissed: [], welcomed: true })
  },
}

export const Default: Story = {}

export const Favourited: Story = {
  beforeEach: async () => {
    await favouritesItem.setValue({ ids: ['heart-new'], v: 1 })
  },
}

export const Fallback: Story = {
  args: { photo: makePhoto('fallback') },
}

export const ReadOnly: Story = {
  beforeEach: async () => {
    await fakeBrowser.storage.sync.set({ favourites: { ids: ['heart-new'], v: 2 } })
  },
}

/** The details of an own photo, which follow its point to keep in view as the page does. */
function OfOwnPhoto() {
  const photo = useOwnPhotos().photos?.[0]
  const url = STORY_PHOTOS[0]!.sizes[0]!.url
  return photo ? <PhotoInfo onClose={fn()} photo={toPhoto(photo, url)} /> : <></>
}

export const OwnPhoto: Story = {
  render: () => (
    <OwnPhotosTestProvider value={{ photos: makeOwnPhotos(1) }}>
      <OfOwnPhoto />
    </OwnPhotosTestProvider>
  ),
}

/** The whole photo, small, to point at what the page keeps in view. */
export const ChooseView: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(
      await within(canvasElement).findByRole('button', { name: 'Choose what stays in view' }),
    )
  },
  render: OwnPhoto.render,
}
