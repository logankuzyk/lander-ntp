import { createContext } from 'preact'

import type { BillingResult, BillingState } from './client'
import type { PlanId } from './shared/plans'

export type Billing = Omit<BillingState, 'checkout'> & {
  checkout: {
    waiting: boolean
    /** Register a waiting dialog; call the returned function on close or unmount. */
    watch: () => () => void
  }
  openPortal: () => Promise<BillingResult>
  /** Asks the server now. What it answers comes with the state. */
  refresh: () => Promise<BillingResult>
  startCheckout: (plan: PlanId) => Promise<BillingResult>
}

/** Only fixtures provide a value. The product hook owns its live client. */
export const BillingContext = createContext<Billing | null>(null)
