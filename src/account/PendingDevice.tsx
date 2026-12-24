import { useState } from 'preact/hooks'

import { billingWords } from '@/billing/copy'

import { account, type AccountState } from './account'
import { DeviceList } from './DeviceList'
import { ERROR_COPY } from './errors'

/** The same device choice in Account and while signing in to upgrade. */
export function PendingDevice({
  state,
}: {
  state: Extract<AccountState, { status: 'pending-device' }>
}) {
  const [error, setError] = useState('')
  const remove = async (id: string) => {
    setError('')
    const result = await account.removeDevice(id)
    if (!result.ok)
      setError(ERROR_COPY[result.error] ?? 'Couldn’t sign out that device. Try again.')
  }
  const cancel = async () => {
    setError('')
    const result = await account.signOut()
    if (!result.ok) setError(ERROR_COPY[result.error] ?? 'Couldn’t cancel. Try again.')
  }
  return (
    <>
      <p>
        {/* More than one after a plan that allowed more of them has ended. */}
        {state.mustRemove && state.mustRemove > 1
          ? billingWords('device.remove', { count: String(state.mustRemove) })
          : 'Choose a device to sign out so this one can sync'}
      </p>
      <DeviceList devices={state.devices} hideCurrent onSignOut={remove} />
      <button class="settings__button" onClick={cancel} type="button">
        Cancel
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  )
}
