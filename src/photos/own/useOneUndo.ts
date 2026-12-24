import { useEffect, useRef } from 'preact/hooks'

import { billingWords } from '@/billing/copy'
import { UNDO_MS, type UndoNotice } from '@/widgetSystem/useRemoval'

import { useOwnPhotos } from './index'

/**
 * The one Undo the page offers: of the own photo just deleted, or of the Widget just removed. The
 * later takes the other's place, and what the other took away is then gone for good.
 */
export function useOneUndo(widget: UndoNotice | null): UndoNotice | null {
  const { deleted, endUndo, undoDelete } = useOwnPhotos()
  const latest = useRef({ endUndo, widget })
  latest.current = { endUndo, widget }

  const photoId = deleted?.identity
  const widgetId = widget?.identity
  useEffect(() => {
    if (photoId !== undefined) latest.current.widget?.onDismiss()
  }, [photoId])
  useEffect(() => {
    if (widgetId !== undefined) void latest.current.endUndo()
  }, [widgetId])

  // The settings give focus on as their list changes. They may be closed by now.
  const had = useRef(false)
  useEffect(() => {
    if (had.current && photoId === undefined && document.activeElement === document.body) {
      document.querySelector<HTMLElement>('[data-callout-target="settings"]')?.focus()
    }
    had.current = photoId !== undefined
  }, [photoId])

  if (!deleted) return widget
  return {
    action: { label: billingWords('photos.undo'), onClick: () => void undoDelete() },
    autoDismissMs: UNDO_MS,
    identity: deleted.identity,
    message: billingWords('photos.deleted'),
    onDismiss: () => void endUndo(),
  }
}
