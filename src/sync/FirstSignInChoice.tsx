import { useLayoutEffect, useRef } from 'preact/hooks'

import type { FirstSignInChoiceValue } from './client'

type FirstSignInChoiceProps = {
  choose: (value: FirstSignInChoiceValue) => void
}

/**
 * Ask which copy of the page to keep when a first sign-in finds two different pages. It takes no
 * focus as it appears. When it goes with focus on it, focus returns to what had it before, or to
 * the settings' Close button, or to the Edit button.
 */
export function FirstSignInChoice({ choose }: FirstSignInChoiceProps) {
  const section = useRef<HTMLElement>(null)

  // A layout effect, as its cleanup runs while the buttons are still on the page.
  useLayoutEffect(() => {
    const box = section.current
    let before: EventTarget | null = null
    const onFocusIn = ({ relatedTarget }: FocusEvent) => {
      if (!box?.contains(relatedTarget as Node | null)) before = relatedTarget
    }
    box?.addEventListener('focusin', onFocusIn)
    return () => {
      box?.removeEventListener('focusin', onFocusIn)
      if (!box?.contains(document.activeElement)) return
      const target =
        before instanceof HTMLElement && before.isConnected && before !== document.body
          ? before
          : document.querySelector<HTMLElement>('.settings .popover__close, [data-edit-toggle]')
      target?.focus()
    }
  }, [])

  return (
    <section
      aria-labelledby="first-sign-in-choice-title"
      class="callout callout--first-sign-in"
      ref={section}
    >
      <div class="callout__header">
        <strong id="first-sign-in-choice-title">Choose which page to keep</strong>
      </div>
      <p>This choice covers every setting and the Layout.</p>
      <div class="first-sign-in-choice__actions">
        <button class="callout__action" onClick={() => choose('account')} type="button">
          Use your account's page
        </button>
        <button class="callout__action" onClick={() => choose('browser')} type="button">
          Keep this browser's
        </button>
      </div>
    </section>
  )
}
