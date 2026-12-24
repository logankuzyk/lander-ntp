import { useContext, useEffect, useState } from 'preact/hooks'

import { account } from '@/account/account'

import { BillingClient, unknownBilling } from './client'
import { type Billing, BillingContext } from './context'

export type { BillingError, BillingResult } from './client'
export type { Billing } from './context'

const client = new BillingClient({ account })
let users = 0
let stop: (() => void) | undefined

/** The billing face of the page. Null means the signed-in account's plan is not known yet. */
export function useBilling(): Billing {
  const fixture = useContext(BillingContext)
  const [state, setState] = useState(unknownBilling)
  useEffect(() => {
    if (fixture) return
    const unsubscribe = client.subscribe(() => setState(client.state))
    if (users++ === 0) stop = client.start()
    else setState(client.state)
    return () => {
      unsubscribe()
      if (--users === 0) stop?.()
    }
  }, [fixture])
  return (
    fixture ?? {
      ...state,
      checkout: { ...state.checkout, watch: client.watchCheckout },
      openPortal: client.openPortal,
      refresh: client.refresh,
      startCheckout: client.startCheckout,
    }
  )
}
