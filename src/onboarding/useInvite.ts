import { useCallback, useEffect, useState } from 'preact/hooks'

import { signInInviteItem } from './signInInvite'

/**
 * Whether this page has the sign-in invite to offer: it was earned here, or before the page was
 * opened. A page that was open meanwhile leaves it to the one the person is using.
 */
export function useInvite(): { earn: () => void; offered: boolean } {
  const [offered, setOffered] = useState(false)

  useEffect(() => {
    let active = true
    void signInInviteItem.getValue().then((pending) => {
      if (active && pending) setOffered(true)
    })
    return () => {
      active = false
    }
  }, [])

  const earn = useCallback(() => {
    setOffered(true)
    void signInInviteItem.setValue(true)
  }, [])

  return { earn, offered }
}
