import { useEffect, useRef, useState } from 'preact/hooks'

import { billingWords } from '@/billing/copy'
import { Dialog } from '@/components/Dialog/Dialog'
import { COPY } from '@/onboarding/copy'

import { account, type AccountError, type AccountState, type Device, useAccount } from './account'
import { ACCOUNT_DATA_DISCLOSURE, ERROR_COPY, POLICY_URL } from './copy'
import { DeviceList } from './DeviceList'

const CODE_LENGTH = 6

type SignInDialogProps = {
  /** Signed in, or given up. */
  onClose: () => void
  /** Seeded for Storybook; the page leaves it unset. */
  preview?: {
    asking?: boolean
    code?: string
    email?: string
    error?: string
    state?: AccountState
  }
}

/**
 * Signing in, or signing up, which is the same thing: an address, the code sent to it and, when the
 * account has no place left, which browser to sign out. The page waits behind it, so leaving it half
 * done is asked about first.
 */
export function SignInDialog({ onClose, preview }: SignInDialogProps) {
  const current = useAccount()
  const state = preview?.state ?? current
  const [email, setEmail] = useState(preview?.email ?? '')
  const [sentTo, setSentTo] = useState(preview?.code === undefined ? null : (preview.email ?? ''))
  const [code, setCode] = useState(preview?.code ?? '')
  const [error, setError] = useState(ERROR_COPY[preview?.error ?? ''] ?? '')
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(preview?.asking ?? false)
  // What was running when it was given up has nothing left to say.
  const gone = useRef(false)
  const attempts = useRef(new AbortController())
  useEffect(() => () => void (gone.current = true), [])

  // Here, in another tab, or by a place that came free.
  const isDone = state.status === 'signed-in'
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    if (isDone) close.current()
  }, [isDone])

  /** One request at a time, with what went wrong said in `otherwise` if it has no words of its own. */
  const attempt = async (
    run: () => Promise<{ error: AccountError; ok: false } | { ok: true }>,
    otherwise: string,
  ): Promise<boolean> => {
    if (busy) return false
    setBusy(true)
    setError('')
    const result = await run()
    if (gone.current) return false
    setBusy(false)
    if (!result.ok) setError(ERROR_COPY[result.error] ?? otherwise)
    return result.ok
  }

  const sendCode = async (to: string) => {
    if (!(await attempt(() => account.sendCode(to), 'Couldn’t send a code. Try again.'))) return
    setCode('')
    setSentTo(to)
  }

  const verify = async (digits: string) => {
    if (sentTo === null || digits.length !== CODE_LENGTH) return
    const verified = await attempt(
      () => account.verify(sentTo, digits, attempts.current.signal),
      'Couldn’t sign in. Try again.',
    )
    // The next digits typed are another try.
    if (!verified && !gone.current) setCode('')
  }

  const giveUp = () => {
    // The server may still be answering.
    attempts.current.abort()
    // It has a session already, so that it can wait for a place.
    if (state.status === 'pending-device') void account.signOut()
    onClose()
  }

  const step = asking
    ? 'asking'
    : state.status === 'pending-device'
      ? 'device'
      : sentTo === null
        ? 'email'
        : 'code'

  if (isDone) return null
  return (
    <Dialog
      close={asking ? undefined : { label: 'Close', onPress: () => setAsking(true) }}
      labelledBy="sign-in-title"
      onEscape={() => setAsking(!asking)}
      onPressOutside={() => setAsking(true)}
      returnTo={() => document.querySelector('.settings .popover__close, [data-edit-toggle]')}
      step={step}
    >
      {step === 'asking' && (
        <>
          <h2 id="sign-in-title">Cancel signing in?</h2>
          <p>You can sign in later from Settings.</p>
          <div class="dialog__actions">
            <button
              class="dialog__button"
              data-dialog-focus
              onClick={() => setAsking(false)}
              type="button"
            >
              Keep going
            </button>
            <button class="dialog__link" onClick={giveUp} type="button">
              Cancel sign-in
            </button>
          </div>
        </>
      )}
      {step === 'device' && state.status === 'pending-device' && (
        <DeviceStep
          devices={state.devices}
          mustRemove={state.mustRemove}
          onSignOut={(id) =>
            void attempt(
              () => account.removeDevice(id),
              'Couldn’t sign out that device. Try again.',
            )
          }
        />
      )}
      {step === 'email' && (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            // As the form has it: a password manager may fill it in without a word.
            const typed = new FormData(event.currentTarget).get('email')
            void sendCode(String(typed ?? email).trim())
          }}
        >
          <h2 id="sign-in-title">{COPY['welcome.sign-in']}</h2>
          <p>We’ll email you a code. There’s no password.</p>
          <label class="dialog__field">
            <span>Email</span>
            <input
              autoComplete="email"
              data-dialog-focus
              name="email"
              onInput={(event) => setEmail(event.currentTarget.value)}
              required
              type="email"
              value={email}
            />
          </label>
          {/* Chrome's disclosure rule wants it right where the email is sent from. */}
          <p class="dialog__small">
            {ACCOUNT_DATA_DISCLOSURE}{' '}
            <a href={POLICY_URL} rel="noreferrer" target="_blank">
              Privacy policy
            </a>
          </p>
          <button class="dialog__button dialog__button--wide" disabled={busy} type="submit">
            Send code
          </button>
        </form>
      )}
      {step === 'code' && (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void verify(code)
          }}
        >
          <h2 id="sign-in-title">Check your email</h2>
          <p>Enter the six-digit code sent to {sentTo}.</p>
          <label class="dialog__field">
            <span>Code</span>
            <input
              autoComplete="one-time-code"
              class="dialog__code"
              data-dialog-focus
              inputMode="numeric"
              onInput={(event) => {
                // Pasted with spaces, or with words around it.
                const digits = event.currentTarget.value.replace(/\D/g, '').slice(0, CODE_LENGTH)
                event.currentTarget.value = digits
                setCode(digits)
                void verify(digits)
              }}
              readOnly={busy}
              value={code}
            />
          </label>
          <button
            class="dialog__button dialog__button--wide"
            disabled={busy || code.length !== CODE_LENGTH}
            type="submit"
          >
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
          <div class="dialog__actions dialog__actions--after">
            <button
              class="dialog__link"
              disabled={busy}
              onClick={() => {
                setSentTo(null)
                setError('')
              }}
              type="button"
            >
              Change email
            </button>
            <button
              class="dialog__link"
              disabled={busy}
              onClick={() => sentTo !== null && void sendCode(sentTo)}
              type="button"
            >
              Send a new code
            </button>
          </div>
        </form>
      )}
      {error && !asking && <p role="alert">{error}</p>}
    </Dialog>
  )
}

function DeviceStep({
  devices,
  mustRemove = 1,
  onSignOut,
}: {
  devices: Device[]
  mustRemove?: number
  onSignOut: (id: string) => void
}) {
  return (
    <>
      <h2 data-dialog-focus id="sign-in-title" tabIndex={-1}>
        You’ve reached your device limit
      </h2>
      <p>
        {/* More than one after a plan that allowed more of them has ended. */}
        {mustRemove > 1
          ? billingWords('device.remove', { count: String(mustRemove) })
          : 'Choose a device to sign out so this one can sync.'}
      </p>
      <DeviceList devices={devices} hideCurrent onSignOut={onSignOut} />
    </>
  )
}
