import { useEffect, useRef } from 'preact/hooks'

import { Wordmark } from '@/components/Wordmark/Wordmark'
import { COPY } from '@/onboarding/copy'
import { useLeave } from '@/onboarding/useLeave'

type WelcomeProps =
  | {
      /** The warning shown when a stray press would end the new-install tour. */
      tourLeave: { onLeave: () => void; onStay: () => void }
    }
  | {
      onSignIn: () => void
      /** Closed without the tour: Skip or Escape. */
      onSkip: () => void
      onTour: () => void
    }

/**
 * Greets a new install, in the middle of the page, and offers a tour or signing in. It fades
 * in, and out again before the answer is acted on.
 */
export function Welcome(props: WelcomeProps) {
  const tourLeave = 'tourLeave' in props ? props.tourLeave : undefined
  const onSkip = 'onSkip' in props ? props.onSkip : undefined
  const onTour = 'onTour' in props ? props.onTour : undefined
  const onSignIn = 'onSignIn' in props ? props.onSignIn : undefined
  const dialog = useRef<HTMLDialogElement>(null)
  const { leave, leaving } = useLeave()
  const stay = useRef(tourLeave?.onStay)
  stay.current = tourLeave?.onStay
  const answer = tourLeave?.onStay ?? onSkip

  // As a modal, so focus stays inside and the page behind is out of reach until it is answered.
  useEffect(() => {
    dialog.current?.showModal()
    if (stay.current) dialog.current?.querySelector<HTMLButtonElement>('button')?.focus()
  }, [])

  return (
    <dialog
      aria-label={tourLeave ? 'Leave the tour?' : `${COPY['welcome.heading-prefix']}Lander`}
      class={leaving ? 'welcome welcome--leaving' : 'welcome'}
      // Escape would close a modal dialog on the spot: held back, so it fades like a skip.
      onCancel={(event) => {
        event.preventDefault()
        if (answer) leave(answer)
      }}
      // The browser closes it regardless on a second Escape.
      onClose={tourLeave ? tourLeave.onStay : onSkip}
      onKeyDown={(event) => {
        if (tourLeave && event.key === 'Escape') event.stopPropagation()
      }}
      ref={dialog}
    >
      <h1 id="welcome-heading">
        {!tourLeave && <span class="welcome__greeting">{COPY['welcome.heading-prefix']}</span>}
        <Wordmark />
      </h1>
      {tourLeave ? (
        <>
          <p>{COPY['tour-leave.body']}</p>
          <div class="welcome__actions">
            <button class="callout__action" onClick={() => leave(tourLeave.onStay)} type="button">
              {COPY['tour-leave.stay']}
            </button>
            <button class="welcome__skip" onClick={() => leave(tourLeave.onLeave)} type="button">
              {COPY['tour-leave.leave']}
            </button>
          </div>
        </>
      ) : (
        <>
          <p>{COPY['welcome.body']}</p>
          <div class="welcome__actions">
            <button class="welcome__skip" onClick={() => onSkip && leave(onSkip)} type="button">
              {COPY['welcome.skip']}
            </button>
            <button class="callout__action" onClick={() => onTour && leave(onTour)} type="button">
              {COPY['welcome.tour']}
            </button>
            <button class="welcome__skip" onClick={() => onSignIn && leave(onSignIn)} type="button">
              {COPY['sign-in']}
            </button>
          </div>
        </>
      )}
    </dialog>
  )
}
