import { useEffect, useState } from 'preact/hooks'

import { isFavourite, toggleFavourite } from '@/backdrop/favourites'
import { useFavourites } from '@/backdrop/useFavourites'
import { billingWords as w } from '@/billing/copy'
import { HeartIcon } from '@/components/FavouriteHeart/HeartIcon'
import { CloseIcon } from '@/components/Popover/CloseIcon'
import { usePopover } from '@/components/Popover/usePopover'
import { NewMark } from '@/onboarding/NewMark'
import { recordSeen, useSeen } from '@/onboarding/useSeen'
import { useOwnPhotos } from '@/photos/own'
import type { ShownPhoto } from '@/photos/schema'
import type { StorageItemOptions } from '@/settings/useStorageItem'
import { formatDateTaken } from '@/utils/time'

import { ChooseView } from './ChooseView'

type PhotoInfoProps = {
  /** Overrides the browser locale; for tests. */
  locale?: string
  onClose: () => void
  photo: ShownPhoto
  /** Keeps focus on the update note when its walk opens details. */
  quiet?: boolean
  saveOutcome?: StorageItemOptions
}

/** Camera settings for the current photo, and what can be done with an own one. Opened with the ⓘ button or the `i` key. */
export function PhotoInfo({ locale, onClose, photo, quiet = false, saveOutcome }: PhotoInfoProps) {
  const { close, container } = usePopover(onClose, { keepFocus: quiet })
  const favourites = useFavourites(saveOutcome)
  const marked = isFavourite(favourites.value.ids, photo.id)
  const heartSeen = useSeen('photo-heart')

  // Opening photo details is the first time this mark can be seen. It remains visible for this
  // open panel and is gone the next time details are opened.
  useEffect(() => {
    if (heartSeen.seen === false) void recordSeen(['photo-heart'])
  }, [heartSeen.seen])

  const { exif } = photo
  const rows: [string, string][] = [
    ['Camera', exif.camera],
    ['Focal length', exif.focalLength],
    ['Aperture', exif.aperture],
    ['Shutter', exif.shutter],
    ['ISO', exif.iso],
    ['Taken', formatDateTaken(exif.dateTaken, locale)],
    ['Location', photo.location],
  ].filter((row): row is [string, string] => Boolean(row[1]))

  return (
    <div
      aria-label="Photo details"
      class="popover photo-info"
      data-callout-target="photo-details"
      ref={container}
      role="dialog"
    >
      <header class="popover__header">
        <h2>Photo details</h2>
        {heartSeen.seen === false && <NewMark />}
        {photo.id !== 'fallback' && (
          <button
            aria-label={marked ? 'Remove from favourites' : 'Favourite'}
            aria-pressed={marked}
            class="photo-info__favourite"
            data-callout-target="photo-heart"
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
        <button
          aria-label="Close photo details"
          class="popover__close"
          onClick={onClose}
          ref={close}
          type="button"
        >
          <CloseIcon />
        </button>
      </header>

      {photo.own && <p>{w('photos.yours')}</p>}
      {rows.length > 0 ? (
        <dl class="photo-info__rows">
          {rows.map(([label, value]) => (
            <div class="photo-info__row" key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        !photo.own && <p class="photo-info__empty">No camera details for this photo.</p>
      )}

      {photo.own && <OwnPhotoActions key={photo.id} onClose={onClose} photo={photo} />}
      {(photo.pageUrl || photo.printUrl) && (
        <p class="photo-info__links">
          {photo.pageUrl && <a href={photo.pageUrl}>View on logankuzyk.com</a>}
          {photo.printUrl && <a href={photo.printUrl}>Buy a print</a>}
        </p>
      )}
    </div>
  )
}

function OwnPhotoActions({ onClose, photo }: Pick<PhotoInfoProps, 'onClose' | 'photo'>) {
  const { remove, setFocus } = useOwnPhotos()
  const [isChoosing, setIsChoosing] = useState(false)
  return (
    <>
      {isChoosing && <ChooseView onChoose={(point) => setFocus(photo.id, point)} photo={photo} />}
      <p class="photo-info__links">
        <button
          aria-expanded={isChoosing}
          class="settings__link"
          onClick={() => setIsChoosing(!isChoosing)}
          type="button"
        >
          {w('photos.view')}
        </button>
        <button
          class="settings__link"
          onClick={() => {
            // Its Undo is in the page's notice, and the page moves on to another photo.
            onClose()
            void remove(photo.id)
          }}
          type="button"
        >
          {w('photos.deleteThis')}
        </button>
      </p>
    </>
  )
}
