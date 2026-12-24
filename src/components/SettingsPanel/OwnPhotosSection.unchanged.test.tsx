import { screen } from '@testing-library/preact'

import { STORY_PHOTOS } from '@/test/fixtures'
import { type BillingFixture, renderWithBilling } from '@/test/renderWithBilling'

import { SettingsPanel } from './SettingsPanel'
import meta from './SettingsPanel.stories'

/**
 * The section's markup from before there were own photos: whoever is offered nothing may not learn
 * here that there is something to buy. Update this snapshot only for a change to the rest of it.
 */
it.each<[string, BillingFixture]>([
  ['signed out', {}],
  ['a free account', { signedIn: true }],
  ['a plan that is not known yet', { entitlement: null, offer: true, signedIn: true }],
])('is the Background section as it was for %s, with the Offer closed', async (_name, fixture) => {
  renderWithBilling(
    <SettingsPanel
      currentId={null}
      onChange={() => {}}
      onClose={() => {}}
      photos={STORY_PHOTOS}
      settings={meta.args.settings}
    />,
    fixture,
  )
  await screen.findByRole('switch', { name: 'Favourites only' })
  const markup = screen.getByRole('tabpanel').innerHTML.replace(/P\d+-\d+/g, 'id')
  expect(markup).toMatchSnapshot()
})
