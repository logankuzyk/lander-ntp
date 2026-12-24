import { useEffect, useRef, useState } from 'preact/hooks'

import { CloseIcon } from '@/components/Popover/CloseIcon'
import type { OwnPhotos } from '@/photos/own'

/** Where an own photo's thumbnail is, or undefined while it is on its way or cannot be had. */
export function useThumbnail(id: string, open: OwnPhotos['openThumbnail']): string | undefined {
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
  return url
}

type DeleteOwnPhotoProps = { id: string; label: string; onDelete: () => void }

export function DeleteOwnPhoto({ id, label, onDelete }: DeleteOwnPhotoProps) {
  return (
    <button
      aria-label={label}
      class="gallery__favourite own-photos__delete"
      data-own-photo={id}
      onClick={onDelete}
      type="button"
    >
      <CloseIcon />
    </button>
  )
}

/**
 * Takes focus on from a photo that was deleted in this part of the settings: to the next one there,
 * or else the button above them. It goes to the photo itself when its Undo brings that back.
 */
export function useFocusAfterDelete(
  { deleted: offered, photos }: OwnPhotos,
  part: '.gallery' | '.own-photos',
) {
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
    if (isThere) focusOn(part, last.id)
    else if (document.activeElement === document.body) focusOn(part, last.next)
    if (offered?.id === last.id) last.hadUndo = true
    else if (last.hadUndo || isThere) deleted.current = null
  })
  return deleted
}

/** The photo with this id, or what is there without it. */
function focusOn(part: string, id: string | undefined) {
  const photos = [...document.querySelectorAll<HTMLElement>(`${part} .own-photos__delete`)]
  const target =
    photos.find((button) => button.dataset.ownPhoto === id) ??
    document.querySelector<HTMLElement>(`${part} .settings__button, ${part} .chip`) ??
    photos.at(-1) ??
    document.querySelector<HTMLElement>('.settings [role="tab"][aria-selected="true"]')
  target?.focus()
}
