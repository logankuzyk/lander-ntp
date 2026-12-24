import { useEffect, useRef, useState } from 'preact/hooks'

import { useSignedIn } from '@/account/useSignedIn'
import type { Settings } from '@/settings/schema'

import { type CalloutInfo, NEWS } from './callouts'
import type { Onboarding } from './storage'

/**
 * The news callout to show, if any: the first one not yet dismissed that still has something
 * to point out. Null for `onboarding` or `settings` while they aren't known, and until the
 * welcome has been answered. One whose feature turns out to be unavailable holds the others
 * back rather than being skipped, so they keep their order when it returns.
 *
 * One a page load: once the one shown is dismissed, the next waits for a later page.
 */
export function useNews(
  onboarding: Onboarding | null,
  settings: Settings | null,
): CalloutInfo | null {
  const signedIn = useSignedIn()
  const first =
    (onboarding?.welcomed &&
      settings &&
      NEWS.find(
        (callout) =>
          !onboarding.dismissed.includes(callout.id) &&
          (callout.relevant?.(settings) ?? true) &&
          !(callout.signedOut && signedIn),
      )) ||
    null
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
  const shownId = useRef<string | null>(null)
  if (news) shownId.current ??= news.id
  return news && news.id === shownId.current ? news : null
}
