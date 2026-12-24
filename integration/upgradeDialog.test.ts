// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { h } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { afterEach, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { AccountContext } from '../src/account/account.js'
import { BillingClient } from '../src/billing/client.js'
import { BillingContext } from '../src/billing/context.js'
import { openUpgrade, UpgradeDialog } from '../src/components/UpgradeDialog/UpgradeDialog.js'
import { makeDevice, makeServer } from './devices.js'

// The orchestrator runs this against the real account server and FakeStripeGateway.
// The only tab opened is fakeBrowser's in-memory tab; no request goes to Stripe.
afterEach(() => {
  act(cleanup)
  vi.restoreAllMocks()
})

it('goes from checkout to the paid plan through the real account routes', async () => {
  const server = await makeServer({ billing: true })
  const device = makeDevice(server)
  await device.signIn()
  server.entitlements.markPreview(server.accountId())
  const billing = new BillingClient({ account: device.account, storage: device.storage })
  // Give the fake gateway a URL the client accepts; still no external connection.
  vi.spyOn(server.stripe, 'createCheckoutSession').mockResolvedValue({
    url: 'https://checkout.stripe.com/fixture',
  })
  const tab = vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({} as never)
  const stop = billing.start()
  try {
    await billing.refresh()
    function Page() {
      const [state, setState] = useState(billing.state)
      useEffect(() => billing.subscribe(() => setState(billing.state)), [])
      return h(
        AccountContext.Provider,
        { value: device.account.state },
        h(
          BillingContext.Provider,
          {
            value: {
              ...state,
              checkout: { ...state.checkout, watch: billing.watchCheckout },
              openPortal: billing.openPortal,
              refresh: billing.refresh,
              startCheckout: billing.startCheckout,
            },
          },
          h(UpgradeDialog, { blocked: false, onSignIn: () => {} }),
        ),
      )
    }
    render(h(Page, {}))
    act(() => openUpgrade('account'))
    const pay = await screen.findByRole('button', { name: 'Continue to Stripe' })
    fireEvent.click(pay)
    fireEvent.click(pay)
    await screen.findByText('Stripe’s page is open in another tab.')
    expect(tab).toHaveBeenCalledTimes(1)
    server.entitlements.grantComplimentary(server.accountId())
    fireEvent.click(screen.getByRole('button', { name: "I've paid, check again" }))
    await waitFor(() =>
      expect(screen.getByText('Lander Plus is ready. You can now use:')).toBeTruthy(),
    )
    expect(billing.state.offer.upgrade).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  } finally {
    stop()
  }
})
