import { act, fireEvent, render, screen, within } from '@testing-library/preact'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import type { Billing } from '@/billing/context'
import { type Entitlement, NO_ENTITLEMENT } from '@/billing/shared/entitlement'
import { fakeAccountServer } from '@/test/accountServer'
import { BillingTestProvider, renderWithBilling } from '@/test/renderWithBilling'

import { account, AccountClient, AccountContext } from './account'
import { AccountSection } from './AccountSection'
import { PlanRow } from './PlanRow'

const plan = (over: Partial<Entitlement> = {}): Entitlement => ({
  ...NO_ENTITLEMENT,
  periodEnd: '2027-02-12T12:00:00.000Z',
  plan: 'monthly',
  state: 'active',
  ...over,
})
const ended = plan({ endedAt: '2027-01-03T12:00:00.000Z', state: 'ended' })
const KEPT = 'Everything you made is kept. You cannot add photos, or widgets beyond the free 8.'
const FAILED =
  'Your last payment failed. Lander Plus stays on while Stripe tries again. To update your card, use Manage subscription.'

const buttons = () => screen.queryAllByRole('button').map(({ textContent }) => textContent)
const lines = (container: Element) =>
  [...container.querySelectorAll('p:not([role])')].map(({ textContent }) => textContent)

it.each<[string, Entitlement, boolean, string[], string[]]>([
  ['free', NO_ENTITLEMENT, true, ['Free'], ['Upgrade', 'Check again']],
  [
    'monthly',
    plan(),
    true,
    ['Lander Plus, paid monthly', 'Renews on February 12, 2027.'],
    ['Manage subscription', 'Check again'],
  ],
  [
    'yearly, with the Offer closed',
    plan({ plan: 'yearly' }),
    false,
    ['Lander Plus, paid yearly', 'Renews on February 12, 2027.'],
    ['Manage subscription', 'Check again'],
  ],
  [
    'cancelled',
    plan({ cancelsAt: '2027-02-10T12:00:00.000Z' }),
    true,
    ['Lander Plus, paid monthly', 'Paid until February 10, 2027. It does not renew.'],
    ['Manage subscription', 'Check again'],
  ],
  [
    'with a failed payment',
    plan({ state: 'past_due' }),
    true,
    ['Lander Plus, paid monthly', FAILED],
    ['Manage subscription', 'Check again'],
  ],
  [
    'ended',
    ended,
    true,
    ['Free', 'Your plan ended on January 3, 2027.', KEPT],
    ['Upgrade', 'Manage subscription', 'Check again'],
  ],
  [
    'ended, with the Offer closed',
    ended,
    false,
    ['Free', 'Your plan ended on January 3, 2027.', KEPT],
    ['Manage subscription', 'Check again'],
  ],
  [
    'complimentary',
    plan({ periodEnd: null, plan: 'complimentary' }),
    true,
    ['Lander Plus, free of charge'],
    ['Check again'],
  ],
])('says what the plan is: %s', (_name, entitlement, offer, words, actions) => {
  const { container } = renderWithBilling(<PlanRow />, { entitlement, offer, signedIn: true })
  expect(lines(container)).toEqual(words)
  expect(buttons()).toEqual(actions)
})

it.each([
  ['free with the Offer closed', NO_ENTITLEMENT, false],
  ['not known yet', null, true],
])('says nothing when it is %s', (_name, entitlement, offer) => {
  const { container } = renderWithBilling(<PlanRow />, { entitlement, offer, signedIn: true })
  expect(container.innerHTML).toBe('')
})

/** The row, with the plan changed as an answer of the server would. */
function draw(overrides: Partial<Billing>) {
  let entitlement = plan()
  const ui = () => (
    <BillingTestProvider entitlement={entitlement} overrides={overrides} signedIn>
      <PlanRow />
    </BillingTestProvider>
  )
  const view = render(ui())
  return (next: Entitlement) => {
    entitlement = next
    view.rerender(ui())
  }
}
const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
  })
const status = () => screen.getByRole('status').textContent

it('opens the customer page once for two presses', async () => {
  let answer = (_result: { ok: true }) => {}
  const openPortal = vi.fn<Billing['openPortal']>(
    () =>
      new Promise((resolve) => {
        answer = resolve
      }),
  )
  draw({ openPortal })
  await press('Manage subscription')
  await press('Manage subscription')
  expect(openPortal).toHaveBeenCalledTimes(1)
  await act(async () => answer({ ok: true }))
  expect(status()).toBe('')
  await press('Manage subscription')
  expect(openPortal).toHaveBeenCalledTimes(2)
})

it('says why the customer page did not open', async () => {
  draw({ openPortal: async () => ({ error: 'too-many-tries', ok: false }) })
  await press('Manage subscription')
  expect(status()).toBe('Too many tries. Wait a little while, then try again.')
})

it('says when a check finds nothing new, and lets the plan speak when it does', async () => {
  let update: ReturnType<typeof draw> = () => {}
  let next = plan()
  const refresh = vi.fn(async () => {
    update(next)
    return { ok: true } as const
  })
  update = draw({ refresh })
  await press('Check again')
  expect(status()).toBe('Your plan has not changed.')
  next = ended
  await press('Check again')
  expect(status()).toBe('')
  expect(screen.getByText('Your plan ended on January 3, 2027.')).toBeTruthy()
})

it('says why a check failed', async () => {
  draw({ refresh: async () => ({ error: 'network', ok: false }) })
  await press('Check again')
  expect(status()).toBe('Couldn’t connect. Check your connection and try again.')
})

describe('in the account section', () => {
  const signedIn = { devices: [], email: 'person@example.com', notice: 'none', status: 'signed-in' }
  const section = (entitlement: Entitlement | null, offer = true) =>
    renderWithBilling(
      <AccountContext.Provider value={signedIn as never}>
        <AccountSection deleteOpenInitially onSignIn={() => {}} />
      </AccountContext.Provider>,
      { entitlement, offer, signedIn: true },
    )

  it('says that nothing was deleted when the subscription could not be cancelled', async () => {
    vi.spyOn(account, 'deleteAccount').mockResolvedValue({
      error: 'billing-unavailable',
      ok: false,
    })
    section(plan())
    const dialog = screen.getByRole('dialog')
    fireEvent.input(within(dialog).getByRole('textbox'), {
      target: { value: 'person@example.com' },
    })
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete account' }))
    })
    expect(screen.getByRole('alert').textContent).toBe(
      'Your account was not deleted, because your subscription could not be cancelled. Try again later, or write to support@logankuzyk.com.',
    )
  })

  it('asks for a plan that is not known yet as the deletion opens', async () => {
    const refresh = vi.fn(async () => ({ ok: true }) as const)
    const draw = (entitlement: Entitlement | null) =>
      renderWithBilling(
        <AccountContext.Provider value={signedIn as never}>
          <AccountSection onSignIn={() => {}} />
        </AccountContext.Provider>,
        { entitlement, overrides: { refresh }, signedIn: true },
      )
    const { unmount } = draw(plan())
    await press('Delete account')
    expect(refresh).not.toHaveBeenCalled()
    unmount()
    draw(null)
    await press('Delete account')
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('has one Upgrade button', () => {
    section(NO_ENTITLEMENT)
    expect(screen.getAllByRole('button', { name: 'Upgrade' })).toHaveLength(1)
  })

  it('names photos and calendars before deleting an account that has or had the plan', () => {
    const says = () => screen.queryByText(/deletes the photos you added/) !== null
    for (const [entitlement, expected] of [
      [plan(), true],
      [ended, true],
      [NO_ENTITLEMENT, false],
      [null, false],
    ] as const) {
      const { unmount } = section(entitlement)
      expect(says()).toBe(expected)
      unmount()
    }
  })

  it.each<[string, Entitlement | null, boolean]>([
    ['one that renews', plan(), true],
    ['one that is cancelled for later', plan({ cancelsAt: '2027-02-10T12:00:00.000Z' }), true],
    ['one with a failed payment', plan({ state: 'past_due' }), true],
    ['one that ended', ended, false],
    ['a complimentary one', plan({ plan: 'complimentary' }), false],
    ['none', NO_ENTITLEMENT, false],
    ['one not known', null, false],
  ])('warns before deleting that it cancels a subscription: %s', (_name, entitlement, warns) => {
    section(entitlement)
    expect(screen.queryByText(/This also cancels your Lander Plus subscription/) !== null).toBe(
      warns,
    )
  })
})

it('hears that the account was not deleted, as its subscription was not cancelled', async () => {
  const server = fakeAccountServer()
  const client = new AccountClient({ fetch: server.fetch })
  await fakeBrowser.storage.local.set({ account: { email: 'person@example.com', token: 'token' } })
  server.answer = () => Response.json({ error: 'billing_unavailable' }, { status: 503 })
  expect(await client.deleteAccount()).toEqual({ error: 'billing-unavailable', ok: false })
  // A server that is down says nothing of a subscription.
  server.answer = () => new Response('Bad gateway', { status: 503 })
  expect(await client.deleteAccount()).toEqual({ error: 'http-error', ok: false })
  expect(await fakeBrowser.storage.local.get('account')).not.toEqual({})
})
