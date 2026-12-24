import type { Meta, StoryObj } from '@storybook/preact-vite'
import { useState } from 'preact/hooks'
import { userEvent, within } from 'storybook/test'

import { AccountContext, type AccountState } from '@/account/account'
import type { BillingError, BillingResult } from '@/billing'
import { billingWords } from '@/billing/copy'
import { NO_ENTITLEMENT } from '@/billing/shared/entitlement'
import { BillingTestProvider } from '@/test/renderWithBilling'

import { withPage } from '../../../.storybook/withPage'
import { openUpgrade, UpgradeDialog } from './UpgradeDialog'

type Scene = 'done' | 'pending' | 'ready' | 'signedOut' | 'unknown' | 'waiting' | BillingError

function UpgradeStory({ scene }: { scene: Scene }) {
  const [paid, setPaid] = useState(false)
  const state: AccountState =
    scene === 'signedOut'
      ? { notice: 'none', status: 'signed-out' }
      : scene === 'pending'
        ? {
            devices: [
              {
                browser: 'Firefox',
                createdAt: '2026-11-01T00:00:00Z',
                current: false,
                id: 'old',
                lastUsedAt: '2026-11-01T00:00:00Z',
                os: 'Windows',
              },
            ],
            email: 'person@example.com',
            notice: 'none',
            status: 'pending-device',
          }
        : { devices: [], email: 'person@example.com', notice: 'none', status: 'signed-in' }
  const checkout = async (): Promise<BillingResult> => {
    if (scene === 'done') {
      setPaid(true)
      return { ok: true }
    }
    if (scene === 'ready') return { ok: true }
    return { error: scene as BillingError, ok: false }
  }
  return (
    <AccountContext.Provider value={state}>
      <BillingTestProvider
        entitlement={
          paid
            ? { ...NO_ENTITLEMENT, plan: 'yearly', state: 'active' }
            : scene === 'unknown' || scene === 'pending'
              ? null
              : NO_ENTITLEMENT
        }
        offer
        overrides={{
          // As it is left when the plan becomes unknown with the dialog open.
          ...(scene === 'unknown' || scene === 'pending'
            ? { offer: { manage: false, upgrade: true } }
            : {}),
          checkout: { waiting: scene === 'waiting', watch: () => () => {} },
          startCheckout: checkout,
        }}
        signedIn={scene !== 'signedOut'}
      >
        <button class="settings__button" onClick={() => openUpgrade('account')} type="button">
          {billingWords('upgrade')}
        </button>
        <UpgradeDialog blocked={false} onSignIn={() => {}} />
      </BillingTestProvider>
    </AccountContext.Provider>
  )
}
const meta = {
  args: { scene: 'ready' as Scene },
  component: UpgradeStory,
  decorators: [withPage],
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Upgrade' }))
    if (!['pending', 'ready', 'signedOut', 'unknown', 'waiting'].includes(args.scene)) {
      await userEvent.click(await canvas.findByRole('button', { name: 'Continue to Stripe' }))
    }
  },
  render: (args: { scene: Scene }) => <UpgradeStory {...args} />,
  title: 'UpgradeDialog',
} satisfies Meta<typeof UpgradeStory>
export default meta
type Story = StoryObj<typeof meta>
export const SignedOut: Story = { args: { scene: 'signedOut' } }
export const PendingDevice: Story = { args: { scene: 'pending' } }
export const Unknown: Story = { args: { scene: 'unknown' } }
export const Ready: Story = { args: { scene: 'ready' } }
export const Waiting: Story = { args: { scene: 'waiting' } }
export const Done: Story = { args: { scene: 'done' } }
export const SellingOff: Story = { args: { scene: 'selling-off' } }
export const AlreadySubscribed: Story = { args: { scene: 'already-subscribed' } }
export const Offline: Story = { args: { scene: 'network' } }
export const Phone: Story = {
  args: { scene: 'ready' },
  globals: { viewport: { value: 'phone390' } },
}
export const Short: Story = {
  args: { scene: 'ready' },
  globals: { viewport: { value: 'short1366' } },
}
