import { act, fireEvent, render, screen } from '@testing-library/preact'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { AccountOfferStory } from '@/account/AccountSection.stories'
import { billingWords } from '@/billing/copy'
import { words } from '@/billing/words'

import meta, * as stories from './UpgradeDialog.stories'

it('provides every state without storage or network, and uses every suggested word', async () => {
  const fetch = vi.fn(() => {
    throw new Error('No network in stories')
  })
  vi.stubGlobal('fetch', fetch)
  const read = vi.spyOn(fakeBrowser.storage.local, 'get')
  let seen = ''
  for (const name of [
    'SignedOut',
    'PendingDevice',
    'Unknown',
    'Ready',
    'Waiting',
    'Done',
    'SellingOff',
    'AlreadySubscribed',
    'Offline',
  ] as const) {
    const story = stories[name]
    const view = render(meta.render({ ...meta.args, ...story.args }))
    fireEvent.click(screen.getByRole('button', { name: 'Upgrade' }))
    if (['AlreadySubscribed', 'Done', 'Offline', 'SellingOff'].includes(name))
      fireEvent.click(screen.getByRole('button', { name: 'Continue to Stripe' }))
    await act(async () => {})
    const dialog = screen.getByRole('dialog', { name: 'Lander Plus' })
    seen += dialog.textContent + dialog.querySelector('.dialog__close')!.getAttribute('aria-label')!
    if (name === 'Waiting') {
      fireEvent.click(screen.getByRole('button', { name: "I've paid, check again" }))
      await act(async () => {})
      seen += dialog.textContent
    }
    view.unmount()
  }
  const account = render(<AccountOfferStory />)
  seen += account.container.textContent
  account.unmount()
  // The other failures use the same alert path as Offline; check each in its own fixture.
  for (const error of [
    'pending-device',
    'signed-out',
    'too-many-tries',
    'unavailable',
    'no-billing-profile',
  ] as const) {
    const view = render(meta.render({ scene: error }))
    fireEvent.click(screen.getByRole('button', { name: 'Upgrade' }))
    fireEvent.click(screen.getByRole('button', { name: 'Continue to Stripe' }))
    await act(async () => {})
    seen += view.container.textContent
    view.unmount()
  }
  for (const key of Object.keys(words) as (keyof typeof words)[]) {
    // Those of the Account section, the Add menu, Your photos and the news have their own tests.
    if (/^(plan|delete|device|limit|photos|news)\./.test(key)) continue
    expect(seen, `unused words: ${key}`).toContain(billingWords(key))
    expect(billingWords(key)).not.toMatch(/\{|\}|undefined/)
  }
  expect(fetch).not.toHaveBeenCalled()
  expect(read).not.toHaveBeenCalled()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
