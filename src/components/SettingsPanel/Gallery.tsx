import { useMemo, useState } from 'preact/hooks'

import { isFavourite, presentFavourites, toggleFavourite } from '@/backdrop/favourites'
import { useFavourites } from '@/backdrop/useFavourites'
import { billingWords as w } from '@/billing/copy'
import { Chip } from '@/components/Chip/Chip'
import { HeartIcon } from '@/components/FavouriteHeart/HeartIcon'
import { buildSrcSet, objectPosition, thumbnailUrl } from '@/photos/image'
import { type OwnPhotos, useOwnPhotos } from '@/photos/own'
import type { OwnPhoto } from '@/photos/own/storage'
import type { Photo } from '@/photos/schema'
import { availableTags, filterByTag } from '@/photos/tags'
import type { StorageItemOptions } from '@/settings/useStorageItem'

import { DeleteOwnPhoto, useFocusAfterDelete, useThumbnail } from './ownPhotoTiles'

/** Tiles are about 8rem wide, so the 300px rendition covers them even on a 2x screen. */
const TILE_SIZES = '8rem'

type GalleryProps = {
  currentId: string | null
  /** The tag the filter starts on: the one being cycled, when there is just one. */
  initialTag: string | null
  /** Starts with the filter on the person's own photos: they are the ones being cycled. */
  mineFirst?: boolean
  onSelect: (id: string) => void
  photos: readonly Photo[]
  saveOutcome?: StorageItemOptions
}

const photoLabel = (photo: Photo, index: number) =>
  photo.alt ?? photo.location ?? `Photo ${index + 1}`

const NO_OWN_PHOTOS: readonly OwnPhoto[] = []

/**
 * Every photo, to pick the background by hand. The tags only filter what is shown here; which
 * photos get cycled is set above it.
 */
export function Gallery({
  currentId,
  initialTag,
  mineFirst = false,
  onSelect,
  photos,
  saveOutcome,
}: GalleryProps) {
  const own = useOwnPhotos()
  const ownPhotos = own.photos ?? NO_OWN_PHOTOS
  const deleted = useFocusAfterDelete(own, '.gallery')
  const [mineChosen, setMine] = useState(mineFirst)
  const mine = mineChosen && ownPhotos.length > 0
  const tags = useMemo(() => availableTags(photos), [photos])
  const [tag, setTag] = useState<string | null>(() =>
    tags.some(({ slug }) => slug === initialTag) ? initialTag : null,
  )
  const favourites = useFavourites(saveOutcome)
  const presentIds = useMemo(
    () => presentFavourites(favourites.value.ids, [...photos, ...ownPhotos]),
    [favourites.value.ids, ownPhotos, photos],
  )
  const [favouritesOnly, setFavouritesOnly] = useState(false)
  const shown = useMemo((): readonly (OwnPhoto | Photo)[] => {
    if (mine) return ownPhotos
    if (favouritesOnly) {
      const order = new Map(presentIds.map((id, index) => [id, index]))
      return [...photos, ...ownPhotos]
        .filter(({ id }) => order.has(id))
        .sort((a, b) => order.get(a.id)! - order.get(b.id)!)
    }
    const lander = filterByTag(photos, tag)
    return tag === null ? [...ownPhotos, ...lander] : lander
  }, [favouritesOnly, mine, ownPhotos, photos, presentIds, tag])
  // Thumbnails that failed to load, drawn as empty tiles rather than broken images.
  const [broken, setBroken] = useState<ReadonlySet<string>>(() => new Set())

  return (
    <section aria-labelledby="gallery-heading" class="gallery">
      <h3 id="gallery-heading">Gallery</h3>

      {(tags.length > 0 || presentIds.length > 0 || favouritesOnly || ownPhotos.length > 0) && (
        <div aria-label="Filter photos" class="gallery__tags" role="group">
          <Chip
            label="All"
            onClick={() => {
              setFavouritesOnly(false)
              setMine(false)
              setTag(null)
            }}
            pressed={!mine && !favouritesOnly && tag === null}
          />
          {ownPhotos.length > 0 && (
            <Chip
              label={w('photos.mine')}
              onClick={() => {
                setFavouritesOnly(false)
                setMine(!mine)
                setTag(null)
              }}
              pressed={mine}
            />
          )}
          {presentIds.length > 0 && (
            <Chip
              label="Favourites"
              onClick={() => {
                setFavouritesOnly((only) => mine || !only)
                setMine(false)
                setTag(null)
              }}
              pressed={!mine && favouritesOnly}
            />
          )}
          {tags.map(({ name, slug }) => (
            <Chip
              key={slug}
              label={name}
              onClick={() => {
                setFavouritesOnly(false)
                setMine(false)
                setTag(tag === slug ? null : slug)
              }}
              pressed={!mine && !favouritesOnly && tag === slug}
            />
          ))}
        </div>
      )}

      <ul class="gallery__grid">
        {shown.map((photo) => {
          const place = {
            number: String(ownPhotos.findIndex(({ id }) => id === photo.id) + 1),
            total: String(ownPhotos.length),
          }
          const lander = 'sizes' in photo ? (photo as Photo) : null
          const label = lander
            ? photoLabel(lander, photos.indexOf(lander))
            : w('photos.photo', place)
          const marked = isFavourite(favourites.value.ids, photo.id)
          return (
            <li class="gallery__item" key={photo.id}>
              {lander ? (
                <button
                  aria-current={photo.id === currentId ? 'true' : undefined}
                  aria-label={label}
                  class={
                    broken.has(photo.id)
                      ? 'gallery__photo gallery__photo--broken'
                      : 'gallery__photo'
                  }
                  onClick={() => onSelect(photo.id)}
                  type="button"
                >
                  <img
                    alt={label}
                    decoding="async"
                    loading="lazy"
                    onError={() => setBroken((failed) => new Set(failed).add(photo.id))}
                    sizes={TILE_SIZES}
                    src={thumbnailUrl(lander)}
                    srcset={buildSrcSet(lander.sizes)}
                    style={{ objectPosition: objectPosition(lander) }}
                  />
                </button>
              ) : (
                <OwnTile
                  isCurrent={photo.id === currentId}
                  label={label}
                  onSelect={onSelect}
                  open={own.openThumbnail}
                  photo={photo as OwnPhoto}
                />
              )}
              {mine && (
                <DeleteOwnPhoto
                  id={photo.id}
                  label={w('photos.delete', place)}
                  onDelete={() => {
                    const at = ownPhotos.findIndex(({ id }) => id === photo.id)
                    deleted.current = { id: photo.id, next: ownPhotos[at + 1]?.id }
                    void own.remove(photo.id)
                  }}
                />
              )}
              {photo.id !== 'fallback' && (
                <button
                  aria-label={marked ? `Remove ${label} from favourites` : `Favourite ${label}`}
                  aria-pressed={marked}
                  class="gallery__favourite"
                  disabled={!favourites.loaded || favourites.readOnly}
                  onClick={() =>
                    favourites.set({
                      ...favourites.value,
                      ids: toggleFavourite(favourites.value.ids, photo.id),
                    })
                  }
                  type="button"
                >
                  <HeartIcon filled={marked} />
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

type OwnTileProps = {
  isCurrent: boolean
  label: string
  onSelect: (id: string) => void
  open: OwnPhotos['openThumbnail']
  photo: OwnPhoto
}

/** A tile like the others, whose picture comes from the account. */
function OwnTile({ isCurrent, label, onSelect, open, photo: { focus, id } }: OwnTileProps) {
  const url = useThumbnail(id, open)
  return (
    <button
      aria-current={isCurrent ? 'true' : undefined}
      aria-label={label}
      class={url ? 'gallery__photo' : 'gallery__photo gallery__photo--broken'}
      onClick={() => onSelect(id)}
      type="button"
    >
      {url && <img alt="" src={url} style={{ objectPosition: `${focus.x}% ${focus.y}%` }} />}
    </button>
  )
}
