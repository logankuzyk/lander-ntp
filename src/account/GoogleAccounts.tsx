import { useContext, useEffect, useId, useRef, useState } from 'preact/hooks'

import { GoogleContext, useGoogle } from '@/google'
import { googleWords as w } from '@/google/copy'

/** The Google accounts that are connected, to disconnect them. Nothing at all while there are none. */
export function GoogleAccounts() {
  const google = useContext(GoogleContext)
  const { connections, email, plan } = useGoogle(google)
  const [error, setError] = useState('')
  const titleId = useId()
  const title = useRef<HTMLHeadingElement>(null)

  // Read here too, as no Calendar may be on the page to keep the list up to date.
  const mayHaveAny = email !== null && (plan === 'on' || plan === 'paused')
  useEffect(() => {
    if (mayHaveAny) void google.refresh()
  }, [google, mayHaveAny])

  if (!connections?.length) return null

  const disconnect = async (id: string) => {
    setError('')
    const result = await google.disconnect(id)
    if (!result.ok) return setError(w(`error.${result.error}`))
    // The button has gone, and the title too if it was the last.
    title.current?.focus()
  }

  return (
    <section aria-labelledby={titleId}>
      <h3 id={titleId} ref={title} tabIndex={-1}>
        {w('accounts.title')}
      </h3>
      <ul class="account-devices">
        {connections.map(({ account, id }) => (
          <li key={id}>
            <span>{account}</span>
            <button
              aria-label={w('accounts.disconnect.account', { account })}
              class="settings__link"
              onClick={() => void disconnect(id)}
              type="button"
            >
              {w('accounts.disconnect')}
            </button>
          </li>
        ))}
      </ul>
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
