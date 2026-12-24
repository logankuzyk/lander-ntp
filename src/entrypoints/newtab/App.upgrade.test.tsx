import { act, fireEvent, render, screen, within } from '@testing-library/preact'

import { AccountContext } from '@/account/account'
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
  const dialog = screen.getByRole('dialog', { name: 'Lander Plus' })
  expect(dialog.closest('.settings')).toBeNull()
  fireEvent.keyDown(within(dialog).getByRole('button', { name: 'Close' }), { key: 'Escape' })
  expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy()
  expect(document.activeElement).toBe(opener)
  fireEvent.click(opener)
  fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))
  expect(screen.getAllByRole('dialog', { name: 'Lander Plus' })).toHaveLength(1)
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
