import type { Meta, StoryObj } from '@storybook/preact-vite'

import { favouritesItem } from '@/backdrop/favourites'
import { STORY_PHOTOS } from '@/test/fixtures'
import { makeOwnPhotos, OwnPhotosTestProvider } from '@/test/ownPhotos'

import { withPage } from '../../../.storybook/withPage'
import { Gallery } from './Gallery'

const photos = STORY_PHOTOS.map((photo, index) =>
  index === 1
    ? {
        ...photo,
        tags: [...photo.tags, { name: 'Pattern', optIn: true, slug: 'pattern' }],
      }
    : photo,
)

const meta = {
  args: {
    currentId: STORY_PHOTOS[0]?.id ?? null,
    initialTag: null,
    onSelect: () => undefined,
    photos,
  },
  component: Gallery,
  decorators: [withPage],
  title: 'Gallery',
} satisfies Meta<typeof Gallery>
export default meta

type Story = StoryObj<typeof meta>

/** All omits the pattern photo; its tag remains available as a filter. */
export const WithPatternTag: Story = {}

export const WithHearts: Story = {
  beforeEach: async () => {
    await favouritesItem.setValue({ ids: [photos[1]!.id, photos[0]!.id], v: 1 })
  },
}

export const FavouritesChip: Story = WithHearts

export const NoFavourites: Story = {}

/** The person's own photos, each with a button to delete it. */
export const Mine: Story = {
  args: { currentId: 'own-1', mineFirst: true },
  beforeEach: async () => {
    await favouritesItem.setValue({ ids: ['own-0'], v: 1 })
  },
  decorators: [
    (Story) => (
      <OwnPhotosTestProvider value={{ photos: makeOwnPhotos(5) }}>
        <Story />
      </OwnPhotosTestProvider>
    ),
  ],
}
