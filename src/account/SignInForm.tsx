import { useRef, useState } from 'preact/hooks'

import { account } from './account'
import { ACCOUNT_DATA_DISCLOSURE } from './copy'
import { ERROR_COPY } from './errors'
const POLICY_URL = 'https://github.com/logankuzyk/lander-ntp/blob/main/PRIVACY.md'

/** The same sign-in and disclosure wherever the page asks for an account. */
export function SignInForm({
  codeSentInitially = false,
  errorInitially = '',
}: {
  codeSentInitially?: boolean
  errorInitially?: string
}) {
  const [email, setEmail] = useState('')
  const latestEmail = useRef('')
  const [code, setCode] = useState('')
  const [codeSent, setCodeSent] = useState(codeSentInitially)
  const [error, setError] = useState(ERROR_COPY[errorInitially] ?? errorInitially)
  const sendCode = async (event: Event) => {
    event.preventDefault()
    setError('')
    const form = event.currentTarget as HTMLFormElement
    const submittedEmail = form.querySelector<HTMLInputElement>('input[type="email"]')?.value
    if (submittedEmail !== undefined) {
      latestEmail.current = submittedEmail
      setEmail(submittedEmail)
    }
    const result = await account.sendCode((submittedEmail ?? latestEmail.current).trim())
    if (result.ok) setCodeSent(true)
    else setError(ERROR_COPY[result.error] ?? 'Couldn’t send a code. Try again.')
  }

  const signIn = async (event: Event) => {
    event.preventDefault()
    setError('')
    const result = await account.verify(latestEmail.current.trim(), code)
    if (!result.ok) setError(ERROR_COPY[result.error] ?? 'Couldn’t sign in. Try again.')
  }

  const resendCode = async () => {
    setError('')
    const result = await account.sendCode(latestEmail.current.trim())
    if (result.ok) setCode('')
    else setError(ERROR_COPY[result.error] ?? 'Couldn’t send a code. Try again.')
  }

  return (
    <>
      {!codeSent ? (
        <form onSubmit={sendCode}>
          <label class="settings__row">
            <span>Email</span>
            <input
              autoComplete="email"
              name="email"
              onInput={(event) => {
                latestEmail.current = event.currentTarget.value
                setEmail(latestEmail.current)
              }}
              required
              type="email"
              value={email}
            />
          </label>
          {/* Chrome's disclosure rule wants it right where the email is sent from. */}
          <p>
            {ACCOUNT_DATA_DISCLOSURE}{' '}
            <a href={POLICY_URL} rel="noreferrer" target="_blank">
              Privacy policy
            </a>
          </p>
          <button class="settings__button" type="submit">
            Send code
          </button>
        </form>
      ) : (
        <form onSubmit={signIn}>
          <p>Enter the six-digit code sent to {email.trim()}.</p>
          <label class="settings__row">
            <span>Code</span>
            <input
              autoComplete="one-time-code"
              inputMode="numeric"
              maxLength={6}
              onInput={(event) => setCode(event.currentTarget.value)}
              pattern="[0-9]{6}"
              required
              value={code}
            />
          </label>
          <button class="settings__button" type="submit">
            Sign in
          </button>
          <button
            class="settings__link"
            onClick={() => {
              setCodeSent(false)
              setCode('')
              setError('')
            }}
            type="button"
          >
            Change email
          </button>
          <button class="settings__link" onClick={resendCode} type="button">
            Send a new code
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  )
}
