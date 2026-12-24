import { useEffect, useRef, useState } from 'preact/hooks'

import { useSignedIn } from '@/account/useSignedIn'
import { useBilling } from '@/billing'
import type { Settings } from '@/settings/schema'

import { type CalloutInfo, NEWS } from './callouts'
import type { Onboarding } from './storage'

/**
 * The news callout to show, if any: the first one not yet dismissed that still has something
 * to point out. Null for `onboarding` or `settings` while they aren't known, and until the
 * welcome has been answered. One whose feature turns out to be unavailable holds the others
 * back rather than being skipped, so they keep their order when it returns.
 *
 * News of the offer is there only for whoever it is for, and holds nothing back otherwise. It goes
 * by the plan this browser knows of, and asks nobody.
 *
 * One a page load: once the one shown is dismissed, the next waits for a later page.
 */
export function useNews(
  onboarding: Onboarding | null,
  settings: Settings | null,
): CalloutInfo | null {
  const billing = useBilling()
  // `upgrade` alone is true for someone signed out too.
  const offered = billing.signedIn && billing.offer.upgrade
  const signedIn = useSignedIn()
  const shownId = useRef<string | null>(null)
  const left =
    onboarding?.welcomed && settings
      ? NEWS.filter(
          (callout) =>
            !onboarding.dismissed.includes(callout.id) &&
            (callout.relevant?.(settings) ?? true) &&
            !(callout.signedOut && signedIn) &&
            !(callout.offered && !offered),
        )
      : []
  // The one that is up stays, whatever comes on offer before it meanwhile.
  const first = left.find(({ id }) => id === shownId.current) ?? left[0] ?? null
  // Not until it is known whether anyone is signed in.
  const candidate = first?.signedOut && signedIn === null ? null : first
  const [availableId, setAvailableId] = useState<string | null>(null)

  useEffect(() => {
    if (!candidate) return
    let active = true
    void (candidate.available?.() ?? Promise.resolve(true)).then((available) => {
      if (active && available) setAvailableId(candidate.id)
    })
    return () => {
      active = false
    }
  }, [candidate])

  const news = candidate && candidate.id === availableId ? candidate : null
  if (news) shownId.current ??= news.id
  return news && news.id === shownId.current ? news : null
}
