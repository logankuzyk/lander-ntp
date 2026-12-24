import { useEffect, useState } from 'preact/hooks'

import { account } from './account'

/**
 * Whether this browser is signed in, a device waiting for a place included; null until it is
 * known. It asks what is stored and makes no request.
 */
export function useSignedIn(): boolean | null {
  const [signedIn, setSignedIn] = useState<boolean | null>(null)

  useEffect(() => {
    // Only the latest look's answer counts.
    let turn = 0
    const look = async () => {
      const mine = ++turn
      const session = await account.session()
      if (mine === turn) setSignedIn(session !== null || account.state.status === 'pending-device')
    }
    const unwatch = account.watchSession(() => void look())
    void look()
    return () => {
      turn += 1
      unwatch()
    }
  }, [])

  return signedIn
}
