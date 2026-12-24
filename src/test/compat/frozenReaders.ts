import { browser } from 'wxt/browser'

/** Read the locally stored account record as a version predating optional account fields. */
export async function readFrozenAccount(): Promise<{ email: string; token: string } | null> {
  const value: unknown = (await browser.storage.local.get('account')).account
  if (
    typeof value !== 'object' ||
    value === null ||
    !('email' in value) ||
    typeof value.email !== 'string' ||
    !('token' in value) ||
    typeof value.token !== 'string'
  ) {
    return null
  }
  return { email: value.email, token: value.token }
}

/** Read whether a first sign-in is settled using the frozen record shape. */
export async function readFrozenSyncChoice(): Promise<{
  email: string
  state: 'complete' | 'needs-choice'
} | null> {
  const value: unknown = (await browser.storage.local.get('sync-choice'))['sync-choice']
  if (
    typeof value !== 'object' ||
    value === null ||
    !('email' in value) ||
    typeof value.email !== 'string' ||
    !('state' in value) ||
    (value.state !== 'needs-choice' && value.state !== 'complete')
  ) {
    return null
  }
  return { email: value.email, state: value.state }
}

/** Read what this browser knows of its account's items using the frozen record shape. */
export async function readFrozenSync(): Promise<Record<string, unknown> | null> {
  const value: unknown = (await browser.storage.local.get('sync')).sync
  if (
    typeof value !== 'object' ||
    value === null ||
    !('email' in value) ||
    typeof value.email !== 'string' ||
    !('known' in value) ||
    typeof value.known !== 'object' ||
    !('refused' in value) ||
    typeof value.refused !== 'object'
  ) {
    return null
  }
  return value as Record<string, unknown>
}

/** Read the record of an edit that was not sent yet using the frozen record shape. */
export async function readFrozenEdit(name: string): Promise<Record<string, unknown> | null> {
  const key = `sync-edit:${name}`
  const value: unknown = (await browser.storage.local.get(key))[key]
  if (
    typeof value !== 'object' ||
    value === null ||
    !('content' in value) ||
    typeof value.content !== 'string' ||
    !('email' in value) ||
    typeof value.email !== 'string' ||
    !('id' in value) ||
    typeof value.id !== 'string' ||
    !('replaced' in value) ||
    !Array.isArray(value.replaced)
  ) {
    return null
  }
  return value as Record<string, unknown>
}

/** Read Settings with the frozen synced shape. */
export async function readFrozenSettings(): Promise<Record<string, unknown> | null> {
  const value: unknown = (await browser.storage.sync.get('settings')).settings
  if (typeof value !== 'object' || value === null || !('clock' in value) || !('photos' in value)) {
    return null
  }
  return value as Record<string, unknown>
}

/** Read onboarding with the frozen synced shape. */
export async function readFrozenOnboarding(): Promise<Record<string, unknown> | null> {
  const value: unknown = (await browser.storage.sync.get('onboarding')).onboarding
  if (
    typeof value !== 'object' ||
    value === null ||
    !('dismissed' in value) ||
    !Array.isArray(value.dismissed) ||
    !('welcomed' in value) ||
    typeof value.welcomed !== 'boolean'
  ) {
    return null
  }
  return value as Record<string, unknown>
}

/** Read the Layout item without interpreting its version or widget values. */
export async function readFrozenLayout(): Promise<Record<string, unknown> | null> {
  const value: unknown = (await browser.storage.sync.get('layout')).layout
  if (typeof value !== 'object' || value === null || !('v' in value)) return null
  return value as Record<string, unknown>
}
