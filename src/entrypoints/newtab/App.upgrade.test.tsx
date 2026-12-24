import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'

import { AccountContext, type AccountState } from '@/account/account'
import { openUpgrade } from '@/components/UpgradeDialog/UpgradeDialog'
import { BillingTestProvider } from '@/test/renderWithBilling'
import { PAGE_SEEDS, seedPage } from '@/test/seed'

import { App } from './App'

beforeEach(async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('No network')))
  await seedPage(PAGE_SEEDS.accountsNews)
})
afterEach(() => vi.unstubAllGlobals())
function draw(offer: boolean) {
  return render(
    <AccountContext.Provider value={{ notice: 'none', status: 'signed-out' }}>
      <BillingTestProvider offer={offer}>
        <App />
      </BillingTestProvider>
    </AccountContext.Provider>,
  )
}
it('has one page-level dialog that survives closing Settings and consumes Escape in edit mode', async () => {
  draw(true)
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
  fireEvent.click(screen.getByRole('tab', { name: 'Account' }))
  const opener = screen.getByRole('button', { name: 'Upgrade' })
  opener.focus()
  fireEvent.click(opener)
  const dialog = await screen.findByRole('dialog', { name: 'Lander Plus' })
  expect(dialog.closest('.settings')).toBeNull()
  fireEvent.keyDown(within(dialog).getByRole('button', { name: 'Close' }), { key: 'Escape' })
  // The browser's own, which follows the key.
  fireEvent(dialog, new Event('cancel', { cancelable: true }))
  expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy()
  expect(document.activeElement).toBe(opener)
  fireEvent.click(opener)
  fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))
  expect(await screen.findAllByRole('dialog', { name: 'Lander Plus' })).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Settings' }))
})
it('has no Plus content on the page or in Settings with the Offer closed', async () => {
  const view = draw(false)
  await screen.findByRole('button', { name: 'Settings' })
  act(() => openUpgrade('account'))
  expect(view.container.textContent).not.toContain('Lander Plus')
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
  fireEvent.click(screen.getByRole('tab', { name: 'Account' }))
  expect(screen.queryByRole('button', { name: 'Upgrade' })).toBeNull()
  expect(view.container.textContent).not.toContain('Lander Plus')
})
it('opens though nothing is on record of the welcome', async () => {
  await seedPage({})
  draw(true)
  await screen.findByRole('button', { name: 'Settings' })
  act(() => openUpgrade('account'))
  expect(await screen.findByRole('dialog', { name: 'Lander Plus' })).toBeTruthy()
})
it('makes way for signing in, and comes back only to someone who has', async () => {
  let state: AccountState = { notice: 'none', status: 'signed-out' }
  const ui = () => (
    <AccountContext.Provider value={state}>
      <BillingTestProvider offer>
        <App />
      </BillingTestProvider>
    </AccountContext.Provider>
  )
  const { rerender } = render(ui())
  await screen.findByRole('button', { name: 'Settings' })
  const upgradeThenSignIn = async () => {
    act(() => openUpgrade('photos'))
    const upgrade = await screen.findByRole('dialog', { name: 'Lander Plus' })
    fireEvent.click(within(upgrade).getByRole('button', { name: 'Sign in' }))
    const signIn = await screen.findByRole('dialog')
    expect(signIn).not.toBe(upgrade)
    expect(within(signIn).getByRole('textbox')).toBeTruthy()
    expect(document.querySelectorAll('dialog')).toHaveLength(1)
    return signIn
  }

  const givenUp = await upgradeThenSignIn()
  fireEvent.click(within(givenUp).getByRole('button', { name: 'Close' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel sign-in' }))
  await waitFor(() => expect(document.querySelector('dialog')).toBeNull())

  await upgradeThenSignIn()
  state = { devices: [], email: 'person@example.com', notice: 'none', status: 'signed-in' }
  rerender(ui())
  expect(await screen.findByRole('dialog', { name: 'Lander Plus' }, { timeout: 5000 })).toBeTruthy()
  expect(document.querySelectorAll('dialog')).toHaveLength(1)
})
