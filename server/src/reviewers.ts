import type { ServerConfig } from './config.js'
import type { Entitlements } from './entitlements.js'

/** Part of the server's settings. With none of them set there are no reviewers. */
export type ReviewerSettings = Pick<
  ServerConfig,
  'reviewerCode' | 'reviewerEmail' | 'reviewerPaidEmail'
>

const planNote = 'For the store reviewers, by REVIEWER_PAID_EMAIL'

/** The one place that says whether an address is a reviewer's, and which one's. */
export function reviewerKind(
  settings: ReviewerSettings,
  email: string,
): 'paid' | 'unpaid' | undefined {
  if (!settings.reviewerCode) return undefined
  const address = email.toLowerCase()
  if (address === settings.reviewerPaidEmail) return 'paid'
  return address === settings.reviewerEmail ? 'unpaid' : undefined
}

export const isReviewer = (settings: ReviewerSettings, email: string): boolean =>
  reviewerKind(settings, email) !== undefined

/** What a reviewer's account is to have, if it is missing. Returns whether it was given a plan. */
export function giveToReviewer(
  entitlements: Entitlements,
  accountId: string,
  kind: 'paid' | 'unpaid',
): boolean {
  entitlements.markPreview(accountId, { bySetting: true })
  return (
    kind === 'paid' && entitlements.grantComplimentary(accountId, planNote, { bySetting: true })
  )
}

/** For the start: what the settings gave to accounts they no longer name. Not what the owner gave. */
export function takeBackFromReviewers(
  entitlements: Entitlements,
  settings: ReviewerSettings,
): void {
  for (const { accountId, email } of entitlements.givenBySetting()) {
    const kind = reviewerKind(settings, email)
    if (kind !== 'paid') entitlements.revokeComplimentary(accountId, { bySetting: true })
    if (!kind) entitlements.unmarkPreview(accountId, { bySetting: true })
  }
}
