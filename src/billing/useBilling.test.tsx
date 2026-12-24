import { act, renderHook, waitFor } from '@testing-library/preact'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { fakeAccountServer } from '@/test/accountServer'

import { useBilling } from './index'
import { NO_ENTITLEMENT } from './shared/entitlement'

const PAID = { ...NO_ENTITLEMENT, plan: 'monthly', state: 'active' }
const email = 'person@example.com'

it('keeps paid capabilities offline and follows a sign-out in another tab', async () => {
  const server = fakeAccountServer()
  vi.stubGlobal('fetch', server.fetch)
  await fakeBrowser.storage.local.set({
    account: { email, token: 'token' },
    entitlement: { email, entitlement: PAID, preview: false },
  })
  const { result } = renderHook(useBilling)
  expect(result.current.capabilities).toBeNull()
  await waitFor(() => expect(result.current.capabilities?.paid).toBe(true))
  server.answer = () => {
    throw new TypeError('offline')
  }
  await act(async () => {
    await result.current.refresh()
  })
  expect(result.current.capabilities?.paid).toBe(true)
  await act(() => fakeBrowser.storage.local.remove('account'))
  await waitFor(() => expect(result.current.capabilities?.paid).toBe(false))
  expect(await fakeBrowser.storage.local.get('entitlement')).toEqual({})
  vi.unstubAllGlobals()
})

it('renders a billing fixture without reading storage or asking the server', async () => {
  const { renderWithBilling } = await import('@/test/renderWithBilling')
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  function View() {
    const billing = useBilling()
    return (
      <div>
        {billing.capabilities?.paid ? 'paid' : 'free'}:{String(billing.offer.manage)}
      </div>
    )
  }
  const view = renderWithBilling(<View />, {
    entitlement: { ...NO_ENTITLEMENT, plan: 'monthly', state: 'active' },
    offer: false,
    preview: false,
    signedIn: true,
  })
  expect(view.getByText('paid:true')).toBeTruthy()
  expect(fetch).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})
