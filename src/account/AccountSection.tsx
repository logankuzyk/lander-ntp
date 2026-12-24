import { useEffect, useState } from 'preact/hooks'

import { type SyncStatus, useSyncStatus } from '@/sync/client'
import { SyncNow } from '@/sync/SyncNow'

import { account, useAccount } from './account'
import type { AccountState } from './account'
import { ERROR_COPY } from './copy'
import { DeleteAccountDialog } from './DeleteAccountDialog'
import { DeviceList, timeAgo } from './DeviceList'

type AccountSectionProps = {
  deleteOpenInitially?: boolean
  errorInitially?: string
  onSignIn: () => void
  stateOverride?: AccountState
  syncOverride?: SyncStatus
}

export function AccountSection({
  deleteOpenInitially = false,
  errorInitially = '',
  onSignIn,
  stateOverride,
  syncOverride,
}: AccountSectionProps) {
  const currentState = useAccount()
  const state = stateOverride ?? currentState
  const currentSyncStatus = useSyncStatus()
  const syncStatus = syncOverride ?? currentSyncStatus
  const [error, setError] = useState(ERROR_COPY[errorInitially] ?? errorInitially)
  const [devices, setDevices] = useState(state.status === 'signed-in' ? (state.devices ?? []) : [])
  const [deleteOpen, setDeleteOpen] = useState(deleteOpenInitially)
  const [deleted, setDeleted] = useState(false)

  // The question of a first sign-in may arrive at any time, and one dialog is up at once.
  const { needsChoice } = syncStatus
  useEffect(() => {
    if (needsChoice) setDeleteOpen(false)
  }, [needsChoice])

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

  const cancelPending = async () => {
    setError('')
    const result = await account.signOut()
    if (!result.ok) setError(ERROR_COPY[result.error] ?? 'Couldn’t cancel. Try again.')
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
      {state.status === 'signed-in' || state.status === 'pending-device' ? (
        <>
          <p>{state.email}</p>
          {state.status === 'pending-device' ? (
            <>
              <p>Choose a device to sign out so this one can sync</p>
              <DeviceList devices={devices} hideCurrent onSignOut={signOutDevice} />
              <button class="settings__button" onClick={cancelPending} type="button">
                Cancel
              </button>
            </>
          ) : (
            <>
              {syncStatus.needsChoice ? (
                <p role="status">Sync is paused until you choose a layout.</p>
              ) : (
                <div class="account-settings__sync">
                  <p>
                    {syncStatus.syncing
                      ? 'Syncing…'
                      : syncStatus.lastSyncedAt === null
                        ? 'Not synced yet'
                        : `Last synced ${syncedAgo(syncStatus.lastSyncedAt)}`}
                  </p>
                  <SyncNow />
                </div>
              )}
              <p>Up to 3 devices</p>
              <DeviceList devices={devices} onSignOut={signOutDevice} />
              <button class="settings__button" onClick={signOut} type="button">
                Sign out
              </button>
              <button
                class="settings__link"
                onClick={() => {
                  setError('')
                  setDeleteOpen(true)
                }}
                type="button"
              >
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
          <button class="settings__button" onClick={onSignIn} type="button">
            Sign in
          </button>
        </>
      )}
      {error && !deleteOpen && <p role="alert">{error}</p>}
      {deleted && <p role="status">Your account has been deleted.</p>}
      {deleteOpen && !needsChoice && state.status === 'signed-in' && (
        <DeleteAccountDialog
          email={state.email}
          error={error}
          onCancel={() => {
            setDeleteOpen(false)
            setError('')
          }}
          onDelete={deleteAccount}
        />
      )}
    </section>
  )
}

/** The devices' words, with the hours of the last day: a device's own time is only good to the day. */
function syncedAgo(at: number): string {
  const elapsed = Date.now() - at
  if (elapsed < 60_000) return 'just now'
  const hours = Math.floor(elapsed / 3_600_000)
  return hours >= 1 && hours < 24 ? `${hours} ${hours === 1 ? 'hour' : 'hours'} ago` : timeAgo(at)
}
