import type { ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks'

import { CloseIcon } from '@/components/Popover/CloseIcon'

type DialogProps = {
  children: ComponentChildren
  /** A Close button in the top right corner. */
  close?: { label: string; onPress: () => void }
  /** Its name, for a dialog with no heading that says it. Otherwise `labelledBy`. */
  label?: string
  labelledBy?: string
  /** Fades it out: `leaving` of `useLeave`. */
  leaving?: boolean
  /** Escape. Without it the dialog stays until it is answered. */
  onEscape?: () => void
  /** A press on the page around it. */
  onPressOutside?: () => void
  /** Where focus goes when the dialog does and what had focus before it is gone. */
  returnTo?: () => HTMLElement | null
  /** Which of its steps is up, for one that has them: focus starts again on each. */
  step?: string
}

/**
 * The page's one centred dialog, for what has to be answered before anything else: the page behind
 * is out of reach while it is there. Focus starts on what is marked `data-dialog-focus`, or on the
 * first thing that takes it.
 */
export function Dialog({
  children,
  close,
  label,
  labelledBy,
  leaving = false,
  onEscape,
  onPressOutside,
  returnTo,
  step,
}: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const gone = useRef(false)
  const returning = useRef(returnTo)
  returning.current = returnTo

  // A layout effect, as its cleanup runs while the dialog, and focus in it, is still on the page.
  useLayoutEffect(() => {
    const box = dialog.current
    const before = document.activeElement
    return () => {
      gone.current = true
      const focused = document.activeElement
      if (focused && focused !== document.body && !box?.contains(focused)) return
      const had = before instanceof HTMLElement && before !== document.body && before.isConnected
      const target = had ? before : returning.current?.()
      // While it is modal, nothing outside it takes focus.
      if (target && box?.open) box.close()
      target?.focus()
    }
  }, [])

  const show = () => {
    if (!dialog.current?.open) dialog.current?.showModal()
    dialog.current?.querySelector<HTMLElement>('[data-dialog-focus]')?.focus()
  }
  useEffect(show, [step])

  // Focus can be on nothing, in Firefox past the last control or after a press on the words, and a key
  // then goes to the page: its shortcuts, or the Escape of what is open behind this. It is kept from
  // them, and not from the browser, whose own Escape still cancels the dialog. A layout effect, so that
  // the page has its keys back at once.
  useLayoutEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!dialog.current?.contains(event.target as Node | null)) event.stopPropagation()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  return (
    <dialog
      aria-label={label}
      aria-labelledby={labelledBy}
      class={leaving ? 'dialog dialog--leaving' : 'dialog'}
      // The browser would close it on the spot: held back, so it can fade, or stay.
      onCancel={(event) => {
        event.preventDefault()
        if (event.cancelable) onEscape?.()
      }}
      // A second Escape with no press between them cannot be held back. It is opened again, so that
      // what it says of itself and what is on the page stay the same.
      onClose={() => {
        if (gone.current) return
        show()
        onEscape?.()
      }}
      // Not also the Escape of what is open behind it.
      onKeyDown={(event) => {
        if (event.key === 'Escape') event.stopPropagation()
      }}
      // On press, so that selecting text and letting go outside is not one. The page around it is the
      // dialog's own backdrop.
      onPointerDown={(event) => {
        const box = dialog.current
        if (event.button !== 0 || !box || event.target !== box) return
        const { bottom, left, right, top } = box.getBoundingClientRect()
        const { clientX: x, clientY: y } = event
        if (x < left || x > right || y < top || y > bottom) onPressOutside?.()
      }}
      ref={dialog}
    >
      {close && (
        <button
          aria-label={close.label}
          class="popover__close dialog__close"
          onClick={close.onPress}
          type="button"
        >
          <CloseIcon />
        </button>
      )}
      {children}
    </dialog>
  )
}
