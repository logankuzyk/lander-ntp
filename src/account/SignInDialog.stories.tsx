import type { Meta, StoryObj } from '@storybook/preact-vite'

import { SignInDialog } from './SignInDialog'

// Each step as it is reached. Nothing is sent: the account is given, and no button is pressed.
const meta = {
  args: { onClose: () => {} },
  component: SignInDialog,
  title: 'Account/Sign in',
} satisfies Meta<typeof SignInDialog>
export default meta

type Story = StoryObj<typeof meta>

const EMAIL = 'person@example.com'

export const Email: Story = {}

export const EmailPhone: Story = { globals: { viewport: { value: 'phone' } } }

export const NoConnection: Story = { args: { preview: { email: EMAIL, error: 'network-error' } } }

export const ConsentRefused: Story = {
  args: { preview: { email: EMAIL, error: 'consent-refused' } },
}

export const Code: Story = { args: { preview: { code: '123', email: EMAIL } } }

/** A long address breaks where it must. */
export const CodeLongEmail: Story = {
  args: { preview: { code: '', email: `${'a.very.long.address.'.repeat(4)}@example.com` } },
}

export const WrongCode: Story = {
  args: { preview: { code: '', email: EMAIL, error: 'wrong-code' } },
}

export const DeviceLimit: Story = {
  args: {
    preview: {
      state: {
        devices: [device('one', 'Firefox'), device('two', 'Chrome'), device('three', 'Edge')],
        email: EMAIL,
        notice: 'none',
        status: 'pending-device',
      },
    },
  },
}

export const Cancelling: Story = { args: { preview: { asking: true } } }

function device(id: string, browser: string) {
  return {
    browser,
    createdAt: '2026-10-01T00:00:00.000Z',
    current: false,
    id,
    lastUsedAt: '2026-10-17T00:00:00.000Z',
    os: 'macOS',
  }
}
