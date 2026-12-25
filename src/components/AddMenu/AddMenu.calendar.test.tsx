import { fireEvent, screen, waitFor } from '@testing-library/preact'

import { type Entitlement, NO_ENTITLEMENT } from '@/billing/shared/entitlement'
import { UpgradeDialog } from '@/components/UpgradeDialog/UpgradeDialog'
import type { Layout } from '@/layout/slots'
import { onboardingItem } from '@/onboarding/storage'
import { type BillingFixture, renderWithBilling } from '@/test/renderWithBilling'

import { AddMenu } from './AddMenu'

const EMPTY: Layout = { extra: {}, readOnly: false, widgets: [] }
const PAID: Entitlement = { ...NO_ENTITLEMENT, plan: 'yearly', state: 'active' }
const ENDED: Entitlement = { ...PAID, endedAt: new Date().toISOString(), state: 'ended' }

function draw(fixture: BillingFixture) {
  const onCommit = vi.fn()
  const onOpenChange = vi.fn()
  const view = renderWithBilling(
    <>
      <AddMenu layout={EMPTY} loaded onCommit={onCommit} onOpenChange={onOpenChange} open />
      <UpgradeDialog blocked={false} onSignIn={() => {}} />
    </>,
    { signedIn: true, ...fixture },
  )
  return { ...view, onCommit, onOpenChange }
}
const item = () => screen.queryByRole('menuitem', { name: /Google Calendar/ })
const link = () => screen.queryByRole('button', { name: 'Get Google Calendar with Lander Plus' })

it.each<[string, BillingFixture, 'addable' | 'greyed' | 'nothing']>([
  ['pays', { entitlement: PAID }, 'addable'],
  ['pays, with the Offer open', { entitlement: PAID, offer: true }, 'addable'],
  ['has a failed payment', { entitlement: { ...PAID, state: 'past_due' } }, 'addable'],
  ['is free, with the Offer open', { offer: true }, 'greyed'],
  ['is free, with the Offer closed', {}, 'nothing'],
  ['is signed out, with the Offer open', { offer: true, signedIn: false }, 'greyed'],
  ['is signed out, with the Offer closed', { signedIn: false }, 'nothing'],
  ['has a plan that is not known', { entitlement: null, offer: true }, 'nothing'],
  ['lapsed, with the Offer open', { entitlement: ENDED, offer: true }, 'greyed'],
  ['lapsed, with the Offer closed', { entitlement: ENDED }, 'nothing'],
])('shows someone who %s what they can do', (_name, fixture, expected) => {
  const { container, onCommit } = draw(fixture)
  expect(item() !== null).toBe(expected !== 'nothing')
  expect(item()?.hasAttribute('aria-disabled') ?? false).toBe(expected === 'greyed')
  expect(item()?.textContent?.includes('Lander Plus') ?? false).toBe(expected === 'greyed')
  expect(link() !== null).toBe(expected === 'greyed')
  if (expected === 'nothing') expect(container.textContent).not.toMatch(/calendar|Lander Plus/i)
  if (item()) fireEvent.click(item()!)
  expect(onCommit).toHaveBeenCalledTimes(expected === 'addable' ? 1 : 0)
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('opens the upgrade from the link alone, and gives the focus back to Add', () => {
  const { onOpenChange } = draw({ offer: true })
  fireEvent.click(link()!)
  expect(onOpenChange).toHaveBeenCalledWith(false)
  const dialog = screen.getByRole('dialog', { name: 'Lander Plus' })
  // What it was opened for comes first.
  expect(dialog.querySelector('li')?.textContent).toContain('Google Calendar')
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add' }))
})

it.each<[string, BillingFixture, boolean]>([
  ['where it can be added', { entitlement: PAID }, true],
  ['not where it is greyed', { offer: true }, false],
  ['not where it is not shown', {}, false],
])('is marked New once %s', async (_name, fixture, isMarked) => {
  await onboardingItem.setRemoteValue({ dismissed: [], welcomed: true })
  const { container, unmount } = draw(fixture)
  await waitFor(() => expect(container.querySelector('.new-mark')).not.toBeNull())
  expect(item()?.querySelector('.new-mark') != null).toBe(isMarked)
  await waitFor(async () =>
    expect((await onboardingItem.getValue())?.dismissed).toContain('quick-dial'),
  )
  expect((await onboardingItem.getValue())?.dismissed.includes('calendar')).toBe(isMarked)
  unmount()
  const again = draw({ entitlement: PAID })
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect(again.container.querySelectorAll('.new-mark')).toHaveLength(isMarked ? 0 : 1)
})
