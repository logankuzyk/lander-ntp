import { manifestCache } from '@/photos/storage'

/**
 * Whether the photo manifest has opened the Offer for this build's store. Read from the cached
 * manifest, as the weather's addresses are, so it costs no request of its own and a change takes
 * some hours to arrive. Anything but a plain yes is a no. It says nothing of what an account has
 * paid for: closing it only stops new sales.
 *
 * Brave, Opera and Vivaldi install the Chrome build, so they go by its key.
 */
export async function getPaidSwitch(): Promise<boolean> {
  const paid = (await manifestCache.getValue())?.data.paid
  switch (import.meta.env.BROWSER) {
    case 'chrome':
      return paid?.chrome === true
    case 'edge':
      return paid?.edge === true
    case 'firefox':
      return paid?.firefox === true
    default:
      return false
  }
}
