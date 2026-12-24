import type { Meta, StoryObj } from '@storybook/preact-vite'

import { type Entitlement, NO_ENTITLEMENT } from '@/billing/shared/entitlement'
import { UpgradeDialog } from '@/components/UpgradeDialog/UpgradeDialog'
import { BillingTestProvider } from '@/test/renderWithBilling'

import { withPage } from '../../.storybook/withPage'
import { AccountContext, type AccountState } from './account'
import { AccountSection } from './AccountSection'

const plan: Entitlement = {
  ...NO_ENTITLEMENT,
  periodEnd: '2027-02-12T12:00:00.000Z',
  plan: 'yearly',
  state: 'active',
}
const scenes = {
  cancelling: { ...plan, cancelsAt: plan.periodEnd },
  complimentary: { ...plan, periodEnd: null, plan: 'complimentary' },
  ended: { ...plan, endedAt: '2027-01-03T12:00:00.000Z', state: 'ended' },
  failed: { ...plan, state: 'past_due' },
  free: NO_ENTITLEMENT,
  paid: plan,
} satisfies Record<string, Entitlement>

type PlanArgs = { isDeleting?: boolean; scene: keyof typeof scenes }

function AccountPlanStory({ isDeleting = false, scene }: PlanArgs) {
  const state: AccountState = {
    devices: [
      {
        browser: 'Firefox',
        createdAt: '2026-11-01T00:00:00Z',
        current: true,
        id: 'this',
        lastUsedAt: new Date().toISOString(),
        os: 'Windows',
      },
    ],
    email: 'person@example.com',
    notice: 'none',
    status: 'signed-in',
  }
  return (
    <AccountContext.Provider value={state}>
      <BillingTestProvider entitlement={scenes[scene]} offer signedIn>
        <div class="popover">
          <AccountSection deleteOpenInitially={isDeleting} />
        </div>
      </BillingTestProvider>
    </AccountContext.Provider>
  )
}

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
  excludeStories: ['AccountOfferStory'],
  title: 'AccountSection',
} satisfies Meta<typeof AccountOfferStory>
export default meta
export const OfferOpen: StoryObj<typeof meta> = {}

const planStory = (args: PlanArgs) => ({ render: () => <AccountPlanStory {...args} /> })
export const PlanFree: StoryObj<typeof meta> = planStory({ scene: 'free' })
export const PlanPaid: StoryObj<typeof meta> = planStory({ scene: 'paid' })
export const PlanCancelling: StoryObj<typeof meta> = planStory({ scene: 'cancelling' })
export const PlanPaymentFailed: StoryObj<typeof meta> = planStory({ scene: 'failed' })
export const PlanEnded: StoryObj<typeof meta> = planStory({ scene: 'ended' })
export const PlanComplimentary: StoryObj<typeof meta> = planStory({ scene: 'complimentary' })
export const DeleteWithSubscription: StoryObj<typeof meta> = planStory({
  isDeleting: true,
  scene: 'paid',
})
