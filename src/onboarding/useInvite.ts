import { useEffect, useState } from 'preact/hooks'

import { signInInviteItem, watchInviteChanges } from './signInInvite'

/**
 * Whether this page has the sign-in invite to offer: a change was made on it, or before it was
 * opened. A page that was open meanwhile leaves it to the one the person is using.
 */
export function useInvite(): boolean {
  const [offered, setOffered] = useState(false)

  useEffect(() => {
    let active = true
    const offer = () => {
      if (active) setOffered(true)
    }
    void signInInviteItem.getValue().then((pending) => {
      if (pending) offer()
    })
    const unwatch = watchInviteChanges(offer)
    return () => {
      active = false
      unwatch()
    }
  }, [])

  return offered
}
