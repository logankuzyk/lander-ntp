import type { Meta, StoryObj } from '@storybook/preact-vite'

import { UpgradeDialog } from '@/components/UpgradeDialog/UpgradeDialog'
import { BillingTestProvider } from '@/test/renderWithBilling'

import { withPage } from '../../.storybook/withPage'
import { AccountContext } from './account'
import { AccountSection } from './AccountSection'

export function AccountOfferStory() {
  return (
    <AccountContext.Provider value={{ notice: 'none', status: 'signed-out' }}>
      <BillingTestProvider offer>
        <div class="popover">
          <AccountSection />
        </div>
        <UpgradeDialog />
      </BillingTestProvider>
    </AccountContext.Provider>
  )
}
const meta = {
  component: AccountOfferStory,
  decorators: [withPage],
  includeStories: ['OfferOpen'],
  title: 'AccountSection',
} satisfies Meta<typeof AccountOfferStory>
export default meta
export const OfferOpen: StoryObj<typeof meta> = {}
