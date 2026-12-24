import { storage } from 'wxt/utils/storage'

import { account } from '@/account/account'
import { favouritesItem } from '@/backdrop/favourites'
import { backgroundItem } from '@/backdrop/storage'
import { layoutItem } from '@/layout/storage'
import { settingsItem } from '@/settings/storage'
import { exclusively } from '@/storage/guard'

import { onboardingItem } from './storage'

/** A change made here, kept for the next page if this one closes before the offer. */
export const signInInviteItem = storage.defineItem<boolean>('local:sign-in-invite', {
  fallback: false,
})

/**
 * Remembers a change made on this page, and calls back at each. Only the guarded items' own saves
 * count, never an arrival or an onboarding answer.
 */
export function watchInviteChanges(onChange: () => void): () => void {
  const changed = () =>
    exclusively('lander-sign-in-invite-change', async () => {
      const pending = await signInInviteItem.getValue()
      const onboarding = await onboardingItem.getValue()
      if (!onboarding || onboarding.dismissed.includes('sign-in-invite')) return
      if ((await account.session()) || account.state.status === 'pending-device') return
      onChange()
      if (!pending) await signInInviteItem.setValue(true)
    })
  const unwatch = [settingsItem, layoutItem, backgroundItem, favouritesItem].map((item) =>
    item.onSave(changed),
  )
  return () => unwatch.forEach((stop) => stop())
}
