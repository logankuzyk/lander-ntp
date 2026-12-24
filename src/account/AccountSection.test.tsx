import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { vi } from 'vitest'

import { NO_ENTITLEMENT } from '@/billing/shared/entitlement'
import { renderWithBilling } from '@/test/renderWithBilling'

import { account } from './account'
import type { AccountState, Device } from './account'
import { AccountSection } from './AccountSection'
import { ACCOUNT_DATA_DISCLOSURE } from './copy'

const devices: Device[] = [
  {
    browser: 'Firefox',
    createdAt: '2026-10-01T00:00:00.000Z',
    current: false,
    id: 'old-device',
    lastUsedAt: '2026-10-15T00:00:00.000Z',
    os: 'Windows',
  },
  {
    browser: 'Chrome',
    createdAt: '2026-10-02T00:00:00.000Z',
    current: true,
    id: 'this-device',
    lastUsedAt: '2026-10-17T00:00:00.000Z',
    os: 'macOS',
  },
]

const MINUTE = 60_000

const signedIn: AccountState = {
  devices,
  email: 'person@example.com',
  notice: 'none',
  status: 'signed-in',
}

describe('AccountSection', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-07T00:00:00.000Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('says what Lander stores, with the policy, directly above Send code', () => {
    render(<AccountSection stateOverride={{ notice: 'none', status: 'signed-out' }} />)

    // The owner's words.
    expect(ACCOUNT_DATA_DISCLOSURE).toBe('Lander stores your email address, settings, and layout.')
    const sentence = screen.getByText(ACCOUNT_DATA_DISCLOSURE, { exact: false })
    expect(sentence.textContent).toBe(`${ACCOUNT_DATA_DISCLOSURE} Privacy policy`)
    expect(sentence.nextElementSibling).toBe(screen.getByRole('button', { name: 'Send code' }))
  })

  it('lists devices and identifies this device', () => {
    render(<AccountSection stateOverride={signedIn} />)

    expect(screen.getByText('Up to 3 devices')).toBeTruthy()
    expect(screen.getByText('Firefox on Windows, 3 weeks ago')).toBeTruthy()
    expect(screen.getByText('This device')).toBeTruthy()
    expect(
      within(screen.getByRole('list')).getAllByRole('button', { name: 'Sign out' }),
    ).toHaveLength(2)
    expect(screen.queryByText('Choose a device to sign out so this one can sync')).toBeNull()
  })

  it('removes a device selected from the list', async () => {
    const removeDevice = vi
      .spyOn(account, 'removeDevice')
      .mockResolvedValue({ ok: true, value: undefined })
    render(<AccountSection stateOverride={signedIn} />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Sign out' })[0]!)

    expect(removeDevice).toHaveBeenCalledWith('old-device')
    await waitFor(() => expect(screen.queryByText('Firefox on Windows, 3 weeks ago')).toBeNull())
    removeDevice.mockRestore()
  })

  it('asks before deleting the account and explains what stays on this device', () => {
    render(<AccountSection stateOverride={signedIn} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }))

    expect(screen.getByRole('dialog', { name: 'Delete account' })).toBeTruthy()
    expect(screen.getByText(/email, settings and device list/)).toBeTruthy()
    expect(screen.getByText(/page and browser sync/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Confirm delete account' })).toBeTruthy()
  })

  it('offers a device picker only to a pending device, with a cancel action', () => {
    render(
      <AccountSection
        stateOverride={{
          devices,
          email: 'person@example.com',
          notice: 'none',
          status: 'pending-device',
        }}
      />,
    )

    expect(screen.getByText('Choose a device to sign out so this one can sync')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy()
    expect(screen.getByText('Firefox on Windows, 3 weeks ago')).toBeTruthy()
    expect(screen.queryByText('This device')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Delete account' })).toBeNull()
  })

  it.each([
    [null, 'Not synced yet'],
    [0, 'Last synced today'],
    [59 * MINUTE, 'Last synced today'],
    [60 * MINUTE, 'Last synced 1 hour ago'],
    [2.5 * 60 * MINUTE, 'Last synced 2 hours ago'],
    [24 * 60 * MINUTE, 'Last synced 1 day ago'],
    [15 * 24 * 60 * MINUTE, 'Last synced 2 weeks ago'],
  ])('says when it last synced, %j ms ago, as %s', (ago, words) => {
    const lastSyncedAt = ago === null ? null : Date.now() - ago
    render(
      <AccountSection
        stateOverride={signedIn}
        syncOverride={{ lastSyncedAt, needsChoice: false, syncing: false }}
      />,
    )

    expect(screen.getByText(words)).toBeTruthy()
  })

  it('says sync is paused while the question is open, and leaves asking it to the page', () => {
    render(
      <AccountSection
        stateOverride={signedIn}
        syncOverride={{ lastSyncedAt: null, needsChoice: true, syncing: false }}
      />,
    )

    expect(screen.getByRole('status').textContent).toBe('Sync is paused until you choose a page.')
    expect(screen.queryByRole('region', { name: 'Choose which page to keep' })).toBeNull()
  })

  it('cancels the pending device by signing it out', () => {
    const signOut = vi.spyOn(account, 'signOut').mockResolvedValue({ ok: true, value: undefined })
    render(
      <AccountSection
        stateOverride={{
          devices,
          email: 'person@example.com',
          notice: 'none',
          status: 'pending-device',
        }}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(signOut).toHaveBeenCalledOnce()
    signOut.mockRestore()
  })

  it('keeps the delete confirmation open and shows an error when deletion fails', async () => {
    const deleteAccount = vi
      .spyOn(account, 'deleteAccount')
      .mockResolvedValue({ error: 'network-error', ok: false })
    render(<AccountSection stateOverride={signedIn} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete account' }))

    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(deleteAccount).toHaveBeenCalledOnce()
    expect(screen.getByRole('dialog', { name: 'Delete account' })).toBeTruthy()
    deleteAccount.mockRestore()
  })

  it('shows a plain confirmation after account deletion succeeds', async () => {
    const deleteAccount = vi
      .spyOn(account, 'deleteAccount')
      .mockResolvedValue({ ok: true, value: undefined })
    render(<AccountSection stateOverride={signedIn} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete account' }))

    expect((await screen.findByRole('status')).textContent).toBe('Your account has been deleted.')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Delete account' })).toBeNull())
    deleteAccount.mockRestore()
  })

  it('uses day wording through six days ago', () => {
    const sixDaysAgo: Device = {
      ...devices[0]!,
      lastUsedAt: new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString(),
    }
    render(<AccountSection stateOverride={{ ...signedIn, devices: [sixDaysAgo] }} />)

    expect(screen.getByText('Firefox on Windows, 6 days ago')).toBeTruthy()
  })
})

it.each(['signed-out', 'signed-in', 'pending-device'] as const)(
  'keeps the existing %s markup with the Offer closed',
  (status) => {
    const state: AccountState =
      status === 'signed-out' ? { notice: 'none', status } : { ...signedIn, devices, status }
    const view = renderWithBilling(<AccountSection stateOverride={state} />)
    expect(view.container.innerHTML).toMatchSnapshot()
  },
)
it.each(['signed-out', 'signed-in'] as const)(
  'offers Upgrade to %s only while the Offer is open',
  (status) => {
    const state: AccountState = status === 'signed-out' ? { notice: 'none', status } : signedIn
    renderWithBilling(<AccountSection stateOverride={state} />, {
      offer: true,
      signedIn: status === 'signed-in',
    })
    expect(screen.getByRole('button', { name: 'Upgrade' })).toBeTruthy()
  },
)

it.each([
  [NO_ENTITLEMENT, 'Up to 3 devices'],
  [{ ...NO_ENTITLEMENT, plan: 'yearly' as const, state: 'active' as const }, 'Up to 10 devices'],
  [{ ...NO_ENTITLEMENT, plan: 'yearly' as const, state: 'ended' as const }, 'Up to 3 devices'],
  [null, 'Up to 3 devices'],
])('says how many devices the plan allows', (entitlement, words) => {
  renderWithBilling(<AccountSection stateOverride={signedIn} />, { entitlement, signedIn: true })
  expect(screen.getByText(words)).toBeTruthy()
})

it.each([
  [undefined, 'Choose a device to sign out so this one can sync'],
  [1, 'Choose a device to sign out so this one can sync'],
  [4, 'Sign out 4 devices so this one can sync'],
])('says how many devices to sign out: %s', (mustRemove, words) => {
  const state: AccountState = { ...signedIn, devices, mustRemove, status: 'pending-device' }
  renderWithBilling(<AccountSection stateOverride={state} />)
  expect(screen.getByText(words)).toBeTruthy()
})
