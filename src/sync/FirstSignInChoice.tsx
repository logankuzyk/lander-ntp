import { useState } from 'preact/hooks'

import { Dialog } from '@/components/Dialog/Dialog'

import type { FirstSignInChoiceValue } from './client'

type FirstSignInChoiceProps = {
  /** Resolves once it is tried. If it worked, the question is gone by then. */
  choose: (value: FirstSignInChoiceValue) => Promise<void>
  signOut: () => Promise<unknown>
}

/**
 * Asks which copy of the page to keep when a first sign-in finds two different pages. It has to be
 * answered, except when an answer cannot be carried out: signing out then gives the page back.
 */
export function FirstSignInChoice({ choose, signOut }: FirstSignInChoiceProps) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const answer = async (value: FirstSignInChoiceValue) => {
    setBusy(true)
    setFailed(false)
    await choose(value)
    setBusy(false)
    setFailed(true)
  }

  return (
    <Dialog
      labelledBy="first-sign-in-choice-title"
      returnTo={() => document.querySelector('.settings .popover__close, [data-edit-toggle]')}
    >
      {/* Not on a button: a key meant for the page would answer, and there is no undo. */}
      <h2 data-dialog-focus id="first-sign-in-choice-title" tabIndex={-1}>
        Choose which layout to keep
      </h2>
      <p>
        This includes your background and settings. The other one will be replaced, and you can't
        undo this.
      </p>
      <div class="dialog__actions">
        <button
          class="dialog__button"
          disabled={busy}
          onClick={() => void answer('browser')}
          type="button"
        >
          Use local layout
        </button>
        <button
          class="dialog__button"
          disabled={busy}
          onClick={() => void answer('account')}
          type="button"
        >
          Use synced layout
        </button>
      </div>
      {failed && (
        <>
          <p role="alert">
            That didn’t work. Check your connection and try again, or sign out to keep the layout
            you have here.
          </p>
          <div class="dialog__actions">
            <button class="dialog__link" onClick={() => void signOut()} type="button">
              Sign out
            </button>
          </div>
        </>
      )}
    </Dialog>
  )
}
