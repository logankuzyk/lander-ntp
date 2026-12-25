import { fireEvent, screen } from '@testing-library/preact'

import { capabilities } from '@/billing/shared/capabilities'
import { type Entitlement, NO_ENTITLEMENT } from '@/billing/shared/entitlement'
import { UpgradeDialog } from '@/components/UpgradeDialog/UpgradeDialog'
import { checkLayout, type Layout } from '@/layout/slots'
import { type BillingFixture, renderWithBilling } from '@/test/renderWithBilling'

import { AddMenu } from './AddMenu'

const PAID: Entitlement = { ...NO_ENTITLEMENT, plan: 'yearly', state: 'active' }
const ENDED: Entitlement = { ...PAID, endedAt: '2027-01-03T12:00:00.000Z', state: 'ended' }
const FREE_LINE = "That's all 8 widgets. Remove one to add another."
const LAPSED_LINE = 'Your plan ended, so adding stops at 8 widgets. Remove some to add another.'

const clocks = (count: number, label = ''): Layout =>
  checkLayout({
    v: 2,
    widgets: Array.from({ length: count }, (_, index) => ({
      id: `clock${String(index).padStart(3, '0')}`,
      options: label ? { label } : {},
      slot: 'top-left',
      type: 'clock',
    })),
  })

function draw(layout: Layout, fixture: BillingFixture) {
  const onCommit = vi.fn()
  const onOpenChange = vi.fn()
  const view = renderWithBilling(
    <>
      <AddMenu layout={layout} loaded onCommit={onCommit} onOpenChange={onOpenChange} open />
      <UpgradeDialog blocked={false} onSignIn={() => {}} />
    </>,
    { signedIn: true, ...fixture },
  )
  const note = view.container.querySelector('.add-menu__note')?.textContent ?? null
  const clock = screen.getByRole('menuitem', { name: /^Clock/ })
  return {
    ...view,
    canAdd: !clock.ariaDisabled && !clock.hasAttribute('aria-disabled'),
    clock,
    note,
    onCommit,
    onOpenChange,
  }
}
const upgrade = () => screen.queryByRole('button', { name: 'Upgrade' })

it.each<[string, number, BillingFixture, string | null, boolean]>([
  ['free, with the Offer closed', 8, {}, FREE_LINE, false],
  ['free, with the Offer open', 8, { offer: true }, FREE_LINE, true],
  ['free, under the limit', 7, { offer: true }, null, false],
  ['signed out, with the Offer open', 8, { offer: true, signedIn: false }, FREE_LINE, true],
  ['not known yet', 8, { entitlement: null, offer: true }, FREE_LINE, false],
  ['paid', 20, { entitlement: PAID, offer: true }, null, false],
  ['ended, with more than are free', 12, { entitlement: ENDED, offer: true }, LAPSED_LINE, true],
  ['ended, with the Offer closed', 12, { entitlement: ENDED }, LAPSED_LINE, false],
  ['ended, with as many as are free', 8, { entitlement: ENDED }, FREE_LINE, false],
])('says why nothing can be added: %s', (_name, count, fixture, line, offers) => {
  const { canAdd, note } = draw(clocks(count), fixture)
  expect(note).toBe(line)
  expect(canAdd).toBe(line === null)
  expect(upgrade() !== null).toBe(offers)
})

it('adds a ninth for an account that pays', () => {
  const { clock, onCommit } = draw(clocks(8), { entitlement: PAID })
  fireEvent.click(clock)
  expect((onCommit.mock.calls[0]![0] as Layout).widgets).toHaveLength(9)
})

it('says that a Layout is full, with its count, when no Widget can still be stored', () => {
  const { canAdd, note } = draw(clocks(130), { entitlement: PAID, offer: true })
  expect(note).toBe('Your layout is full at 130 widgets. Remove one to add another.')
  expect(canAdd).toBe(false)
  expect(upgrade()).toBeNull()
})

it('closes the menu for the upgrade dialog, which gives the focus back to Add', () => {
  const { onOpenChange } = draw(clocks(8), { offer: true })
  fireEvent.click(upgrade()!)
  expect(onOpenChange).toHaveBeenCalledWith(false)
  const dialog = screen.getByRole('dialog', { name: 'Lander Plus' })
  // What the person came for is first.
  expect(dialog.querySelector('li')?.textContent).toBe('As many widgets as your page has room for')
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add' }))
})

it('mentions no plan to a free account with the Offer closed', () => {
  const { container } = draw(clocks(8), {})
  expect(container.textContent).not.toMatch(/plus|upgrade|plan/i)
  expect(capabilities(NO_ENTITLEMENT, new Date()).widgets).toEqual({ kind: 'count', max: 8 })
})
