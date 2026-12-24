import { createContext } from 'preact'
import { useContext, useEffect, useState } from 'preact/hooks'

import { account } from '@/account/account'

import { type Google, GoogleClient, type GoogleState } from './client'

/** The page's own. It has to be started, which `useCalendars` does. */
export const google = new GoogleClient({ account })

/** Only fixtures provide a value. */
export const GoogleContext = createContext<Google>(google)

/** The account's Google calendars, as this browser knows them. It makes no request. */
export function useGoogle(given?: Google): GoogleState {
  const provided = useContext(GoogleContext)
  const source = given ?? provided
  const [state, setState] = useState(source.state)
  useEffect(() => {
    const update = () => setState(source.state)
    update()
    return source.subscribe(update)
  }, [source])
  return state
}
