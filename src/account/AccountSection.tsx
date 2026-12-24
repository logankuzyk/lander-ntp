import { useEffect, useState } from 'preact/hooks'

import { useBilling } from '@/billing'
import { billingWords } from '@/billing/copy'
import type { Entitlement } from '@/billing/shared/entitlement'
import { FREE } from '@/billing/shared/plans'
import { openUpgrade } from '@/components/UpgradeDialog/UpgradeDialog'
import { type SyncStatus, useSyncStatus } from '@/sync/client'

import { account, useAccount } from './account'
import type { AccountState } from './account'
import { DeviceList, timeAgo } from './DeviceList'
import { ERROR_COPY } from './errors'
import { GoogleAccounts } from './GoogleAccounts'
import { PendingDevice } from './PendingDevice'
import { PlanRow } from './PlanRow'
import { SignInForm } from './SignInForm'

type AccountSectionProps = {
  codeSentInitially?: boolean
  deleteOpenInitially?: boolean
  errorInitially?: string
  stateOverride?: AccountState
  syncOverride?: SyncStatus
}

export function AccountSection({
  codeSentInitially = false,
  deleteOpenInitially = false,
  errorInitially = '',
  stateOverride,
  syncOverride,
}: AccountSectionProps = {}) {
  const { capabilities, entitlement, offer } = useBilling()
  const currentState = useAccount()
  const state = stateOverride ?? currentState
  const currentSyncStatus = useSyncStatus()
  const syncStatus = syncOverride ?? currentSyncStatus
  const [error, setError] = useState(
    state.status === 'signed-out' ? '' : (ERROR_COPY[errorInitially] ?? errorInitially),
  )
  const [devices, setDevices] = useState(state.status === 'signed-in' ? (state.devices ?? []) : [])
  const [deleteOpen, setDeleteOpen] = useState(deleteOpenInitially)
  const [deleted, setDeleted] = useState(false)

  useEffect(() => {
    if (state.status === 'pending-device') setDevices(state.devices)
    if (state.status === 'signed-in' && state.devices) setDevices(state.devices)
    if (state.status === 'signed-in' && !state.devices) {
      void account.devices().then((result) => {
        if (result.ok) setDevices(result.value)
        else setError(ERROR_COPY[result.error] ?? 'Couldn’t load devices. Try again.')
      })
    }
  }, [state])

  const signOut = async () => {
    setError('')
    const result = await account.signOut()
    if (!result.ok) setError(ERROR_COPY[result.error] ?? 'Couldn’t sign out. Try again.')
  }

  const signOutDevice = async (deviceId: string) => {
    setError('')
    const result = await account.removeDevice(deviceId)
    if (!result.ok)
      setError(ERROR_COPY[result.error] ?? 'Couldn’t sign out that device. Try again.')
    else setDevices((current) => current.filter((device) => device.id !== deviceId))
  }

  const deleteAccount = async () => {
    setError('')
    const result = await account.deleteAccount()
    if (result.ok) {
      setDeleteOpen(false)
      setDeleted(true)
    } else {
      setError(ERROR_COPY[result.error] ?? 'Couldn’t delete the account. Try again.')
    }
  }

  return (
    <section aria-label="Account" class="account-settings">
      {offer.upgrade && state.status !== 'signed-in' && (
        <button class="settings__button" onClick={() => openUpgrade('account')} type="button">
          {billingWords('upgrade')}
        </button>
      )}
      {state.status === 'signed-in' || state.status === 'pending-device' ? (
        <>
          <p>{state.email}</p>
          {state.status === 'pending-device' ? (
            <PendingDevice state={state} />
          ) : (
            <>
              {syncStatus.needsChoice ? (
                <p role="status">Sync is paused until you choose a page.</p>
              ) : (
                <p>
                  {syncStatus.syncing
                    ? 'Syncing…'
                    : syncStatus.lastSyncedAt === null
                      ? 'Not synced yet'
                      : `Last synced ${syncedAgo(syncStatus.lastSyncedAt)}`}
                </p>
              )}
              <PlanRow />
              <p>
                {billingWords('device.limit', {
                  count: String(capabilities?.devices ?? FREE.devices),
                })}
              </p>
              <DeviceList devices={devices} onSignOut={signOutDevice} />
              <GoogleAccounts />
              <button class="settings__button" onClick={signOut} type="button">
                Sign out
              </button>
              <button class="settings__link" onClick={() => setDeleteOpen(true)} type="button">
                Delete account
              </button>
            </>
          )}
        </>
      ) : (
        <>
          {state.notice === 'signed-out-elsewhere' && (
            <p role="status">Signed out on another device</p>
          )}
          {state.notice === 'paused-no-consent' && (
            <p role="status">
              Sync is paused: Lander needs your OK to send your email and settings
            </p>
          )}
          <SignInForm codeSentInitially={codeSentInitially} errorInitially={errorInitially} />
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {deleted && <p role="status">Your account has been deleted.</p>}
      {deleteOpen && state.status === 'signed-in' && (
        <dialog aria-labelledby="delete-account-title" open>
          <h2 id="delete-account-title">Delete account</h2>
          <p>This removes the server’s copy of your email, settings and device list.</p>
          <p>Your page and browser sync stay on every device.</p>
          {entitlement && isCharged(entitlement) && <p>{billingWords('delete.subscription')}</p>}
          <button class="settings__button" onClick={deleteAccount} type="button">
            Confirm delete account
          </button>
          <button class="settings__link" onClick={() => setDeleteOpen(false)} type="button">
            Cancel
          </button>
        </dialog>
      )}
    </section>
  )
}

/** Whether Stripe has a subscription for it that is still going. */
const isCharged = ({ plan, state }: Entitlement) =>
  (plan === 'monthly' || plan === 'yearly') && state !== 'ended'

/** The devices' words, with the hours of the last day: a device's own time is only good to the day. */
function syncedAgo(at: number): string {
  const hours = Math.floor((Date.now() - at) / 3_600_000)
  return hours >= 1 && hours < 24 ? `${hours} ${hours === 1 ? 'hour' : 'hours'} ago` : timeAgo(at)
}
