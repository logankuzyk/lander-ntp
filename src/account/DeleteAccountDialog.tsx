import { useState } from 'preact/hooks'

import { billingWords } from '@/billing/copy'
import { Dialog } from '@/components/Dialog/Dialog'

type DeleteAccountDialogProps = {
  /** Whether Stripe still charges for the account, which deleting it ends. */
  cancelsPlan?: boolean
  email: string
  /** What went wrong the last time, if it did. */
  error: string
  /** Whether it may have photos and Google calendars: it has Lander Plus, or had it. */
  hasPaidData?: boolean
  onCancel: () => void
  onDelete: () => Promise<void>
}

/** Asks before an account is deleted, and wants its address typed, as nothing brings it back. */
export function DeleteAccountDialog({
  cancelsPlan = false,
  email,
  error,
  hasPaidData = false,
  onCancel,
  onDelete,
}: DeleteAccountDialogProps) {
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const matches = typed.trim().toLowerCase() === email.trim().toLowerCase()

  const submit = async (event: Event) => {
    event.preventDefault()
    if (!matches || busy) return
    setBusy(true)
    await onDelete()
    setBusy(false)
  }

  return (
    <Dialog labelledBy="delete-account-title" onEscape={onCancel}>
      <h2 id="delete-account-title">Delete account</h2>
      <p>
        This removes the server’s copy of your email, settings and device list. Your page and
        browser sync stay on every device.
      </p>
      {hasPaidData && <p>{billingWords('delete.stored')}</p>}
      {cancelsPlan && <p>{billingWords('delete.subscription')}</p>}
      <form onSubmit={submit}>
        <label class="dialog__field">
          <span>Type {email} to confirm</span>
          <input
            autoComplete="off"
            data-dialog-focus
            onInput={(event) => setTyped(event.currentTarget.value)}
            spellcheck={false}
            type="text"
            value={typed}
          />
        </label>
        <div class="dialog__actions">
          <button class="dialog__link" onClick={onCancel} type="button">
            Cancel
          </button>
          <button class="dialog__button" disabled={!matches || busy} type="submit">
            Delete account
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
      </form>
    </Dialog>
  )
}
