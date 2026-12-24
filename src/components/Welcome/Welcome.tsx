import { Dialog } from '@/components/Dialog/Dialog'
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
  const { leave, leaving } = useLeave()
  const answer = tourLeave?.onStay ?? onSkip

  return (
    <Dialog
      label={tourLeave ? 'Leave the tour?' : `${COPY['welcome.heading-prefix']}Lander`}
      leaving={leaving}
      onEscape={() => answer && leave(answer)}
    >
      <h1 id="welcome-heading">
        {!tourLeave && <span class="welcome__greeting">{COPY['welcome.heading-prefix']}</span>}
        <Wordmark />
      </h1>
      {tourLeave ? (
        <>
          <p>{COPY['tour-leave.body']}</p>
          <div class="dialog__actions">
            <button
              class="dialog__button"
              data-dialog-focus
              onClick={() => leave(tourLeave.onStay)}
              type="button"
            >
              {COPY['tour-leave.stay']}
            </button>
            <button class="dialog__link" onClick={() => leave(tourLeave.onLeave)} type="button">
              {COPY['tour-leave.leave']}
            </button>
          </div>
        </>
      ) : (
        <>
          <p>{COPY['welcome.body']}</p>
          <div class="dialog__actions">
            <button class="dialog__link" onClick={() => onSkip && leave(onSkip)} type="button">
              {COPY['welcome.skip']}
            </button>
            <button class="dialog__button" onClick={() => onTour && leave(onTour)} type="button">
              {COPY['welcome.tour']}
            </button>
            <button class="dialog__link" onClick={() => onSignIn && leave(onSignIn)} type="button">
              {COPY['sign-in']}
            </button>
          </div>
        </>
      )}
    </Dialog>
  )
}
