import { render } from '@testing-library/preact'
import type { ComponentChildren, VNode } from 'preact'

import { type Billing, BillingContext } from '@/billing/context'
import { capabilities } from '@/billing/shared/capabilities'
import { type Entitlement, NO_ENTITLEMENT } from '@/billing/shared/entitlement'

export type BillingFixture = {
  entitlement?: Entitlement | null
  /** The cached Offer switch, independent of the account's preview mark. */
  offer?: boolean
  overrides?: Partial<Billing>
  preview?: boolean
  signedIn?: boolean
}

/** A story or test's billing state. No account, storage, network or tab is touched. */
export function BillingTestProvider({
  children,
  entitlement = NO_ENTITLEMENT,
  offer = false,
  overrides,
  preview = false,
  signedIn = false,
}: BillingFixture & { children: ComponentChildren }) {
  const current = signedIn ? entitlement : NO_ENTITLEMENT
  const allows = current ? capabilities(current, new Date()) : null
  const value: Billing = {
    capabilities: allows,
    checkout: { waiting: false, watch: () => () => {} },
    entitlement: current,
    offer: {
      manage: current?.plan === 'monthly' || current?.plan === 'yearly',
      upgrade: !!allows && !allows.paid && (offer || (signedIn && preview)),
    },
    openPortal: async () => ({ error: signedIn ? 'unavailable' : 'signed-out', ok: false }),
    preview: signedIn && preview,
    refresh: async () => (signedIn ? { ok: true } : { error: 'signed-out', ok: false }),
    signedIn,
    startCheckout: async () => ({ error: signedIn ? 'unavailable' : 'signed-out', ok: false }),
    ...overrides,
  }
  return <BillingContext.Provider value={value}>{children}</BillingContext.Provider>
}

export function renderWithBilling(ui: VNode, fixture: BillingFixture = {}) {
  return render(<BillingTestProvider {...fixture}>{ui}</BillingTestProvider>)
}
