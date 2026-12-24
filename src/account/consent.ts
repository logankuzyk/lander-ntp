import { browser } from 'wxt/browser'

const SIGN_IN_DATA = ['locationInfo', 'personallyIdentifyingInfo', 'authenticationInfo'] as const

/** Ask before sending an email address or syncing a Layout from this device. */
export async function requestSignInConsent(): Promise<boolean> {
  if (import.meta.env.BROWSER !== 'firefox') return true
  try {
    // `data_collection` is newer than the typings.
    const permissions = { data_collection: [...SIGN_IN_DATA] }
    return await browser.permissions.request(
      permissions as Parameters<typeof browser.permissions.request>[0],
    )
  } catch {
    return false
  }
}

/** Whether this device still allows the data the account client sends. */
export async function signInConsented(): Promise<boolean> {
  if (import.meta.env.BROWSER !== 'firefox') return true
  try {
    const permissions = { data_collection: [...SIGN_IN_DATA] }
    return await browser.permissions.contains(
      permissions as Parameters<typeof browser.permissions.contains>[0],
    )
  } catch {
    return false
  }
}
