import { MARKS, NEWS } from './callouts'
import { onboardingItem, pendingItem } from './storage'

/**
 * What a new install has recorded as seen. Not the news of an offer: nobody has seen that, and
 * whoever signs in later is still to be told once.
 */
export const seenOnInstall = (): string[] => [
  ...NEWS.filter(({ offered }) => !offered).map(({ id }) => id),
  ...MARKS,
]

/**
 * Called by the background script with the reason the browser gives `runtime.onInstalled`,
 * which is the only thing that tells a new install from an update.
 *
 * A new install is welcomed, and skips the news: the welcome tour covers it. An update from a
 * version that kept no record is not welcomed, and gets all of the news. Once there is a
 * record it is left alone, whether this device wrote it or another one synced it here: news
 * added later shows to anyone who hasn't dismissed it.
 */
export async function recordInstall(reason: string): Promise<void> {
  if (reason !== 'install' && reason !== 'update') return
  if (await onboardingItem.getValue()) return
  // Not synced until the welcome is answered: see pendingItem.
  if (reason === 'install') {
    await pendingItem.setValue({ dismissed: seenOnInstall(), welcomed: false })
  } else {
    await onboardingItem.setValue({ dismissed: [], welcomed: true })
  }
}
