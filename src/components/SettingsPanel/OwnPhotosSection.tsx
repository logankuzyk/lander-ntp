import { useEffect, useRef, useState } from 'preact/hooks'

import { useBilling } from '@/billing'
import { billingWords as w } from '@/billing/copy'
import { PAID } from '@/billing/shared/plans'
import { CloseIcon } from '@/components/Popover/CloseIcon'
import { openUpgrade } from '@/components/UpgradeDialog/UpgradeDialog'
import { type OwnPhotos, useOwnPhotos } from '@/photos/own'

/** HEIC too, so that it can be picked and is answered with what to do, and not greyed out. */
const PICKED = 'image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif,.heic,.heif'

/**
 * The person's own photos: to add to while the plan is paid, and to look through and delete after a
 * Lapse. Anyone else sees what they are while Lander Plus is on offer, and nothing at all when it
 * is not.
 */
export function OwnPhotosSection() {
  const { capabilities, offer, refresh: refreshPlan } = useBilling()
  const own = useOwnPhotos()
  const { failed, watch } = own
  const photos = own.photos ?? []
  const canAdd = capabilities?.canUpload === true
  const mayHaveSome = canAdd || capabilities?.lapsed === true
  const hasList = canAdd || (mayHaveSome && (photos.length > 0 || failed.length > 0))
  const section = useRef<HTMLElement>(null)
  const deleted = useFocusAfterDelete(own)

  useEffect(() => {
    if (mayHaveSome) return watch()
  }, [mayHaveSome, watch])

  // The plan has ended, and this browser has not heard.
  const isRefused = failed.some(({ reason }) => reason === 'not-paid')
  useEffect(() => {
    if (isRefused) void refreshPlan()
  }, [isRefused, refreshPlan])

  if (!hasList && !offer.upgrade) return null
  return (
    <section aria-labelledby="own-photos-heading" class="own-photos" ref={section}>
      <h3 id="own-photos-heading">{w('photos.title')}</h3>
      {canAdd ? (
        <AddPhotos own={own} />
      ) : (
        <>
          <p class="settings__note">{w(hasList ? 'photos.lapsed' : 'photos.offer')}</p>
          {offer.upgrade && (
            <button class="settings__button" onClick={() => openUpgrade('photos')} type="button">
              {w('upgrade')}
            </button>
          )}
        </>
      )}
      {hasList && (
        <>
          <Progress own={own} />
          {failed.length > 0 && (
            <button
              class="settings__link own-photos__clear"
              onClick={() => {
                own.clearFailed()
                section.current?.querySelector('button')?.focus()
              }}
              type="button"
            >
              {w('photos.clear')}
            </button>
          )}
          {own.deleteFailed && <p role="alert">{w('photos.deleteFailed')}</p>}
          {photos.length > 0 && (
            <ul class="gallery__grid">
              {photos.map(({ focus, id }, index) => {
                const place = { number: String(index + 1), total: String(photos.length) }
                return (
                  <li class="gallery__item" key={id}>
                    <Thumbnail
                      focus={focus}
                      id={id}
                      name={w('photos.photo', place)}
                      open={own.openThumbnail}
                    />
                    <button
                      aria-label={w('photos.delete', place)}
                      class="gallery__favourite own-photos__delete"
                      data-own-photo={id}
                      onClick={() => {
                        deleted.current = { id, next: photos[index + 1]?.id }
                        void own.remove(id)
                      }}
                      type="button"
                    >
                      <CloseIcon />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}
    </section>
  )
}

function AddPhotos({ own }: { own: OwnPhotos }) {
  const input = useRef<HTMLInputElement>(null)
  const count = own.photos?.length
  const isFull = count !== undefined && count >= PAID.photos
  return (
    <>
      <div class="settings__row">
        <button
          aria-describedby="own-photos-about"
          aria-disabled={isFull}
          class="settings__button"
          onClick={() => {
            if (!isFull) input.current?.click()
          }}
          type="button"
        >
          {w('photos.add')}
        </button>
        {count !== undefined && <span>{w('photos.count', { count: String(count) })}</span>}
        <input
          accept={PICKED}
          hidden
          multiple
          onChange={({ currentTarget }) => {
            own.add([...(currentTarget.files ?? [])])
            // So that the same file can be picked again.
            currentTarget.value = ''
          }}
          ref={input}
          type="file"
        />
      </div>
      <p class="settings__note" id="own-photos-about">
        {w(isFull ? 'photos.full' : 'photos.kinds')}
      </p>
      {own.photos === null && (
        <p class="settings__note">
          {w(own.unread ? 'photos.unread' : 'photos.loading')}{' '}
          {own.unread && (
            <button class="settings__link" onClick={() => void own.refresh()} type="button">
              {w('retry')}
            </button>
          )}
        </p>
      )}
    </>
  )
}

/**
 * What there is to say of the uploads. Always there, so that a screen reader hears what is put in
 * it, and only that.
 */
function Progress({ own: { added, failed, uploading } }: { own: OwnPhotos }) {
  // Not of uploads that ended before the settings were opened.
  const hasSeen = useRef(false)
  if (uploading) hasSeen.current = true
  const line = uploading
    ? w('photos.uploading', {
        name: uploading.name,
        number: String(uploading.number),
        total: String(uploading.total),
      })
    : hasSeen.current && added > 0
      ? w('photos.added', { count: String(added) })
      : ''
  return (
    <div aria-atomic="false" class="own-photos__progress" role="status">
      {line && <p>{line}</p>}
      {failed.length > 0 && (
        <>
          <p id="own-photos-failed">{w('photos.failed')}</p>
          <ul aria-labelledby="own-photos-failed">
            {failed.map(({ id, name, reason }) => (
              <li key={id}>
                <strong>{name}</strong> {w(`photos.error.${reason}`)}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

type ThumbnailProps = {
  focus: { x: number; y: number }
  id: string
  name: string
  open: OwnPhotos['openThumbnail']
}

/** An empty tile while the picture is on its way, and when it cannot be had. */
function Thumbnail({ focus, id, name, open }: ThumbnailProps) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    let isOver = false
    let release = () => {}
    void open(id).then((opened) => {
      if (isOver) return opened?.release()
      if (!opened) return
      release = opened.release
      setUrl(opened.url)
    })
    return () => {
      isOver = true
      release()
    }
  }, [id, open])
  return (
    <div
      aria-label={name}
      class={url ? 'gallery__photo' : 'gallery__photo gallery__photo--broken'}
      role="img"
    >
      {url && <img alt="" src={url} style={{ objectPosition: `${focus.x}% ${focus.y}%` }} />}
    </div>
  )
}

/**
 * Takes focus on from a photo that was deleted: to the next one, or else the button above them. It
 * goes to the photo itself when its Undo brings that back.
 */
function useFocusAfterDelete({ deleted: offered, photos }: OwnPhotos) {
  const deleted = useRef<{
    hadUndo?: boolean
    id: string
    isGone?: boolean
    next: string | undefined
  } | null>(null)
  // After every render, as focus is lost by the photo's going and by its Undo's.
  useEffect(() => {
    const last = deleted.current
    if (!last || !photos) return
    const isThere = photos.some(({ id }) => id === last.id)
    if (isThere && !last.isGone) return
    last.isGone = true
    if (isThere) focusOn(last.id)
    else if (document.activeElement === document.body) focusOn(last.next)
    if (offered?.id === last.id) last.hadUndo = true
    else if (last.hadUndo || isThere) deleted.current = null
  })
  return deleted
}

/** The photo with this id, or what is there without it. */
function focusOn(id: string | undefined) {
  const photos = [...document.querySelectorAll<HTMLElement>('.own-photos__delete')]
  const target =
    photos.find((button) => button.dataset.ownPhoto === id) ??
    document.querySelector<HTMLElement>('.own-photos .settings__button') ??
    photos.at(-1) ??
    document.querySelector<HTMLElement>('.settings [role="tab"][aria-selected="true"]')
  target?.focus()
}
