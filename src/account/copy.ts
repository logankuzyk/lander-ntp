import { billingWords } from '@/billing/copy'

export const ACCOUNT_DATA_DISCLOSURE = 'Lander stores your email address, settings, and layout.'

/** Made from `PRIVACY.md` by `server/src/pages`. */
export const POLICY_URL = 'https://lander.logankuzyk.com/privacy'

export const ERROR_COPY: Record<string, string> = {
  // Only deleting an account is refused for this.
  'billing-unavailable': billingWords('delete.refused'),
  'consent-refused': 'Lander needs your OK to send your email and settings.',
  'http-error': 'Couldn’t complete that request. Try again.',
  'network-error': 'Couldn’t connect. Check your connection and try again.',
  'signed-out': 'You’ve been signed out. Request a new code to sign in.',
  'too-many-tries': 'Too many tries. Wait a little while, then try again.',
  'wrong-code': 'That code is wrong or has expired. Check it and try again.',
}
