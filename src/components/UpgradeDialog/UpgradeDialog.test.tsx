import { act, fireEvent, render, screen, within } from '@testing-library/preact'

import { AccountContext, type AccountState } from '@/account/account'
import config from '@/account/config'
import type { BillingResult } from '@/billing'
import { type Billing, BillingContext } from '@/billing/context'
import { capabilities } from '@/billing/shared/capabilities'
import { NO_ENTITLEMENT } from '@/billing/shared/entitlement'

import { openUpgrade, UpgradeDialog } from './UpgradeDialog'

const signedOut: AccountState = { notice: 'none', status: 'signed-out' }
const signedIn: AccountState = {
  devices: [],
  email: 'person@example.com',
  notice: 'none',
  status: 'signed-in',
}
function fixture(overrides: Partial<Billing> = {}): Billing {
  return {
    capabilities: capabilities(NO_ENTITLEMENT, new Date()),
    checkout: { waiting: false, watch: vi.fn(() => vi.fn()) },
    entitlement: NO_ENTITLEMENT,
    offer: { manage: false, upgrade: true },
    openPortal: vi.fn(async (): Promise<BillingResult> => ({ ok: true })),
    preview: false,
    refresh: vi.fn(async (): Promise<BillingResult> => ({ ok: true })),
    signedIn: true,
    startCheckout: vi.fn(async (): Promise<BillingResult> => ({ ok: true })),
    ...overrides,
  }
}
function draw(billing = fixture(), state = signedIn) {
  const onSignIn = vi.fn()
  const ui = (next: Billing, account: AccountState, blocked = false) => (
    <AccountContext.Provider value={account}>
      <BillingContext.Provider value={next}>
        <button onClick={() => openUpgrade('account')}>Open</button>
        <UpgradeDialog blocked={blocked} onSignIn={onSignIn} />
      </BillingContext.Provider>
    </AccountContext.Provider>
  )
  const view = render(ui(billing, state))
  const opener = screen.getByRole('button', { name: 'Open' })
  opener.focus()
  fireEvent.click(opener)
  return {
    ...view,
    onSignIn,
    opener,
    update: (next: Billing, account = state, blocked = false) =>
      view.rerender(ui(next, account, blocked)),
  }
}
it('renders nothing with the Offer closed, even when asked to open', () => {
  const show = vi.spyOn(HTMLDialogElement.prototype, 'showModal')
  draw(fixture({ offer: { manage: false, upgrade: false } }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(show).not.toHaveBeenCalled()
  show.mockRestore()
})
it('shows the plan and its price before signing in, which it leaves to the page', () => {
  const { onSignIn } = draw(fixture(), signedOut)
  const dialog = screen.getByRole('dialog', { name: 'Lander Plus' })
  expect(
    within(dialog).getByText(/US\$3 a month or US\$24 a year, plus applicable tax/),
  ).toBeTruthy()
  expect(within(dialog).queryByRole('button', { name: 'Continue to Stripe' })).toBeNull()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Sign in' }))
  expect(onSignIn).toHaveBeenCalledTimes(1)
})
it('makes way for another dialog, and comes back after it to who has signed in', () => {
  const view = draw(fixture(), signedOut)
  view.update(fixture(), signedOut, true)
  expect(screen.queryByRole('dialog')).toBeNull()
  view.update(fixture(), signedIn, true)
  expect(screen.queryByRole('dialog')).toBeNull()
  view.update(fixture(), signedIn)
  expect(screen.getByRole('button', { name: 'Continue to Stripe' })).toBeTruthy()
})
it('does not come back to someone who gave up signing in', () => {
  const view = draw(fixture(), signedOut)
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  view.update(fixture(), signedOut, true)
  view.update(fixture(), signedOut)
  expect(screen.queryByRole('dialog')).toBeNull()
  // It opens again when it is asked to.
  act(() => openUpgrade('account'))
  expect(screen.getByRole('dialog')).toBeTruthy()
})
it('chooses yearly first and continues automatically after sign-in', () => {
  const billing = fixture()
  const view = draw(billing, signedOut)
  view.update(billing, signedIn)
  expect((screen.getByRole('radio', { name: 'US$24 a year' }) as HTMLInputElement).checked).toBe(
    true,
  )
  expect(screen.getByRole('button', { name: 'Continue to Stripe' })).toBeTruthy()
})
it('opens checkout once, watches only while waiting, and keeps done readable when the Offer closes', async () => {
  let resolve!: (result: { ok: true }) => void
  const stop = vi.fn()
  const billing = fixture({
    checkout: { waiting: false, watch: vi.fn(() => stop) },
    startCheckout: vi.fn(
      () =>
        new Promise<{ ok: true }>((done) => {
          resolve = done
        }),
    ),
  })
  const view = draw(billing)
  const pay = screen.getByRole('button', { name: 'Continue to Stripe' })
  act(() => {
    pay.click()
    pay.click()
  })
  expect(billing.startCheckout).toHaveBeenCalledTimes(1)
  expect(billing.startCheckout).toHaveBeenCalledWith('yearly')
  await act(async () => resolve({ ok: true }))
  expect(screen.getByText('Stripe’s page is open in another tab.')).toBeTruthy()
  expect(billing.checkout.watch).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: "I've paid, check again" }))
  expect(
    await screen.findByText('Your plan has not changed yet. You can check again.'),
  ).toBeTruthy()
  view.update({
    ...billing,
    capabilities: capabilities({ ...NO_ENTITLEMENT, plan: 'yearly', state: 'active' }, new Date()),
    offer: { manage: true, upgrade: false },
  })
  expect(screen.getByText('Lander Plus is ready. You can now use:')).toBeTruthy()
  expect(stop).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('radio')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(view.opener)
})
it('can choose again after checkout and stops watching on back and close', async () => {
  const stop = vi.fn()
  const billing = fixture({ checkout: { waiting: false, watch: vi.fn(() => stop) } })
  draw(billing)
  fireEvent.click(screen.getByRole('radio', { name: 'US$3 a month' }))
  fireEvent.click(screen.getByRole('button', { name: 'Continue to Stripe' }))
  await screen.findByText('Stripe’s page is open in another tab.')
  fireEvent.click(screen.getByRole('button', { name: 'Choose again' }))
  expect(stop).toHaveBeenCalledTimes(1)
  expect((screen.getByRole('radio', { name: 'US$3 a month' }) as HTMLInputElement).checked).toBe(
    true,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Continue to Stripe' }))
  await screen.findByText('Stripe’s page is open in another tab.')
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(stop).toHaveBeenCalledTimes(2)
  expect(billing.startCheckout).toHaveBeenLastCalledWith('monthly')
})
it('closes if the Offer closes, and does not reopen when it returns', () => {
  const billing = fixture()
  const view = draw(billing)
  view.update({ ...billing, offer: { manage: false, upgrade: false } })
  expect(screen.queryByRole('dialog')).toBeNull()
  view.update(billing)
  expect(screen.queryByRole('dialog')).toBeNull()
})
it('stays while the plan is not known after signing in, and closes if there is then no Offer', () => {
  const view = draw(fixture(), { notice: 'none', status: 'signed-out' })
  view.update(fixture({ capabilities: null, offer: { manage: false, upgrade: false } }), signedIn)
  expect(screen.getByText('Checking your plan…')).toBeTruthy()
  view.update(fixture({ offer: { manage: false, upgrade: false } }))
  expect(screen.queryByRole('dialog')).toBeNull()
})
it('checks an unknown plan, allows retry and never offers payment until it knows', async () => {
  const billing = fixture({ capabilities: null })
  const view = draw(billing)
  expect(screen.getByText('Checking your plan…')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Continue to Stripe' })).toBeNull()
  await act(async () => {})
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await act(async () => {})
  expect(billing.refresh).toHaveBeenCalledTimes(2)
  view.update(fixture())
  expect(screen.getByRole('button', { name: 'Continue to Stripe' })).toBeTruthy()
})
it('is still there after something else that was in its way', () => {
  const view = draw(fixture(), signedOut)
  view.update(fixture(), signedOut, true)
  view.update(fixture(), signedOut)
  expect(screen.getByRole('dialog')).toBeTruthy()
})
it('has a device that waits for a place get one first, then goes on', () => {
  const waiting: AccountState = {
    devices: [],
    email: 'person@example.com',
    notice: 'none',
    status: 'pending-device',
  }
  const view = draw(fixture({ capabilities: null }), waiting)
  expect(screen.getByText('Sign out a device before continuing.')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Continue to Stripe' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  expect(view.onSignIn).toHaveBeenCalledTimes(1)
  view.update(fixture(), signedIn)
  expect(screen.getByRole('button', { name: 'Continue to Stripe' })).toBeTruthy()
})
it('shows the tax, seller, refund and configured account-server links before paying', () => {
  draw()
  expect(screen.getByText('Plus applicable tax.')).toBeTruthy()
  expect(screen.getByText(/Link, which is Stripe's, sells Lander Plus/)).toBeTruthy()
  expect(screen.getByText(/within 30 days of the first payment/)).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Terms' }).getAttribute('href')).toBe(
    `${config.serverUrl}/terms`,
  )
  expect(screen.getByRole('link', { name: 'Pricing' }).getAttribute('href')).toBe(
    `${config.serverUrl}/pricing`,
  )
})
it.each([
  ['selling-off', 'Lander Plus is not on sale now.'],
  ['already-subscribed', 'This account already has Lander Plus.'],
  ['pending-device', 'Sign out a device before continuing.'],
  ['signed-out', 'You’ve been signed out. Sign in to continue.'],
  ['too-many-tries', 'Too many tries. Wait a little while, then try again.'],
  ['unavailable', 'Couldn’t open the payment page. Try again.'],
  ['no-billing-profile', 'There is no billing profile for this account.'],
  ['network', 'Couldn’t connect. Check your connection and try again.'],
] as const)('explains %s without losing the selected plan', async (error, message) => {
  const billing = fixture({
    startCheckout: vi.fn(async (): Promise<BillingResult> => ({ error, ok: false })),
  })
  const view = draw(billing)
  fireEvent.click(screen.getByRole('radio', { name: 'US$3 a month' }))
  fireEvent.click(screen.getByRole('button', { name: 'Continue to Stripe' }))
  expect((await screen.findByRole('alert')).textContent).toBe(message)
  if (error === 'already-subscribed') {
    view.update({ ...billing, offer: { manage: true, upgrade: false } })
    fireEvent.click(screen.getByRole('button', { name: 'Manage' }))
    expect(billing.openPortal).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Continue to Stripe' })).toBeNull()
  } else {
    expect((screen.getByRole('radio', { name: 'US$3 a month' }) as HTMLInputElement).checked).toBe(
      true,
    )
  }
})
it('announces refresh failures and keeps waiting available', async () => {
  draw(
    fixture({
      checkout: { waiting: true, watch: () => () => {} },
      refresh: vi.fn(async (): Promise<BillingResult> => ({ error: 'network', ok: false })),
    }),
  )
  fireEvent.click(screen.getByRole('button', { name: "I've paid, check again" }))
  expect((await screen.findByRole('alert')).textContent).toContain('Check your connection')
  expect(screen.getByRole('button', { name: "I've paid, check again" })).toBeTruthy()
})
it('starts on the yearly plan, consumes Escape and returns focus', () => {
  const behind = vi.fn()
  document.addEventListener('keydown', behind)
  const { opener } = draw()
  const dialog = screen.getByRole('dialog')
  expect(dialog.contains(document.activeElement)).toBe(true)
  const yearly = screen.getByRole('radio', { name: 'US$24 a year' })
  expect(document.activeElement).toBe(yearly)
  behind.mockClear()
  fireEvent.keyDown(yearly, { key: 'Escape' })
  // The browser's own, which follows the key.
  fireEvent(dialog, new Event('cancel', { cancelable: true }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(behind).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(opener)
  document.removeEventListener('keydown', behind)
})
it('handles the native cancel event and returns focus', () => {
  const { opener } = draw()
  fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(opener)
})
it.each(['calendar', 'devices', 'photos', 'widgets'] as const)(
  'only moves the %s benefit first',
  (reason) => {
    draw()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    act(() => openUpgrade(reason))
    const benefits = screen.getAllByRole('listitem')
    const expected = {
      calendar: 'A Google Calendar',
      devices: 'You can also use',
      photos: 'Your own photos',
      widgets: 'As many widgets',
    }
    expect(benefits).toHaveLength(4)
    expect(benefits[0]?.textContent).toContain(expected[reason])
    expect(screen.getByRole('button', { name: 'Continue to Stripe' })).toBeTruthy()
  },
)
it('keeps an already-subscribed result readable after a portal error', async () => {
  const billing = fixture({
    openPortal: vi.fn(async (): Promise<BillingResult> => ({
      error: 'no-billing-profile',
      ok: false,
    })),
    startCheckout: vi.fn(async (): Promise<BillingResult> => ({
      error: 'already-subscribed',
      ok: false,
    })),
  })
  const view = draw(billing)
  fireEvent.click(screen.getByRole('button', { name: 'Continue to Stripe' }))
  await screen.findByRole('button', { name: 'Manage' })
  view.update({ ...billing, offer: { manage: true, upgrade: false } })
  fireEvent.click(screen.getByRole('button', { name: 'Manage' }))
  expect(await screen.findByText('There is no billing profile for this account.')).toBeTruthy()
  expect(screen.getByRole('dialog')).toBeTruthy()
})

it('stops waiting when the Offer closes or the account becomes pending', () => {
  const stop = vi.fn()
  const billing = fixture({ checkout: { waiting: true, watch: () => stop } })
  const view = draw(billing)
  view.update(billing, {
    devices: [],
    email: 'person@example.com',
    notice: 'none',
    status: 'pending-device',
  })
  expect(stop).toHaveBeenCalledTimes(1)
  expect(screen.getByText('Sign out a device before continuing.')).toBeTruthy()
  view.update({ ...billing, offer: { manage: false, upgrade: false } })
  expect(screen.queryByRole('dialog')).toBeNull()
})
it('ignores a checkout answer after closing, and never reopens itself', async () => {
  let resolve!: (result: BillingResult) => void
  const billing = fixture({
    startCheckout: () =>
      new Promise<BillingResult>((done) => {
        resolve = done
      }),
  })
  draw(billing)
  fireEvent.click(screen.getByRole('button', { name: 'Continue to Stripe' }))
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  await act(async () => resolve({ ok: true }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(billing.checkout.watch).not.toHaveBeenCalled()
})
it('announces unknown-plan failures, then recovers on retry', async () => {
  const billing = fixture({
    capabilities: null,
    refresh: vi.fn(async (): Promise<BillingResult> => ({ error: 'network', ok: false })),
  })
  const view = draw(billing)
  expect((await screen.findByRole('alert')).textContent).toContain('Check your connection')
  expect(screen.queryByRole('radio')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await act(async () => {})
  view.update(fixture())
  expect(screen.getByRole('status').textContent).toBe('Choose a plan')
})
it('opens a native modal and announces the ready, waiting and done states', async () => {
  const show = vi.spyOn(HTMLDialogElement.prototype, 'showModal')
  const billing = fixture()
  const view = draw(billing)
  expect(show).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('status').textContent).toBe('Choose a plan')
  fireEvent.click(screen.getByRole('button', { name: 'Continue to Stripe' }))
  await screen.findByText('Stripe’s page is open in another tab.')
  expect(screen.getByRole('status').textContent).toBe('Stripe’s page is open in another tab.')
  view.update({
    ...billing,
    capabilities: capabilities({ ...NO_ENTITLEMENT, state: 'active' }, new Date()),
    offer: { manage: true, upgrade: false },
  })
  expect(screen.getByRole('status').textContent).toBe('Lander Plus is ready. You can now use:')
  show.mockRestore()
})

it('closes the native modal before restoring focus outside it', () => {
  const view = draw()
  const dialog = screen.getByRole<HTMLDialogElement>('dialog')
  const regained = vi.fn(() => expect(dialog.open).toBe(false))
  view.opener.addEventListener('focus', regained)
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(regained).toHaveBeenCalledTimes(1)
})
it('keeps one live region through ready, waiting and done', async () => {
  const billing = fixture()
  const view = draw(billing)
  const status = screen.getByRole('status')
  fireEvent.click(screen.getByRole('button', { name: 'Continue to Stripe' }))
  await screen.findByText('Stripe’s page is open in another tab.')
  expect(screen.getByRole('status')).toBe(status)
  view.update({
    ...billing,
    capabilities: capabilities({ ...NO_ENTITLEMENT, state: 'active' }, new Date()),
    offer: { manage: true, upgrade: false },
  })
  expect(screen.getByRole('status')).toBe(status)
  expect(status.getAttribute('aria-atomic')).toBe('true')
})

it('replaces a waiting error with the paid confirmation when the plan arrives', async () => {
  const billing = fixture({
    checkout: { waiting: true, watch: () => () => {} },
    refresh: async () => ({ error: 'network', ok: false }),
  })
  const view = draw(billing)
  fireEvent.click(screen.getByRole('button', { name: "I've paid, check again" }))
  await screen.findByRole('alert')
  view.update({
    ...billing,
    capabilities: capabilities({ ...NO_ENTITLEMENT, state: 'active' }, new Date()),
    offer: { manage: true, upgrade: false },
  })
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByText('Lander Plus is ready. You can now use:')).toBeTruthy()
})
