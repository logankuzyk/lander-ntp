import { storage } from 'wxt/utils/storage'

/** The Layout was edited here, kept for the next page if this one closes before the offer. */
export const signInInviteItem = storage.defineItem<boolean>('local:sign-in-invite', {
  fallback: false,
})
