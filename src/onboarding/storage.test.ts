import { describe, expect, it } from 'vitest'
import { browser } from 'wxt/browser'

import { createOnboardingItem, onboardingItem, pendingItem } from './storage'

describe('onboardingItem', () => {
  it('keeps both tabs answers and unknown fields when their records are stale', async () => {
    await browser.storage.sync.set({
      onboarding: { dismissed: ['old'], future: { kept: true }, welcomed: false },
    })
    const first = createOnboardingItem()
    const second = createOnboardingItem()
    await Promise.all([
      first.setValue({ dismissed: ['old', 'accounts', 'sign-in-invite'], welcomed: false }),
      second.setValue({ dismissed: ['old', 'layout'], welcomed: true }),
    ])
    expect(await onboardingItem.getValue()).toEqual({
      dismissed: ['old', 'accounts', 'sign-in-invite', 'layout'],
      future: { kept: true },
      welcomed: true,
    })
  })
  it('reads a newer synced welcome ahead of the pending local welcome without overwriting it', async () => {
    await pendingItem.setValue({ dismissed: [], welcomed: false })
    const newer = { dismissed: [], v: 2, welcomed: true }
    await browser.storage.sync.set({ onboarding: newer })

    expect(await onboardingItem.getValue()).toMatchObject({ welcomed: true })
    await onboardingItem.setValue({ dismissed: ['layout'], welcomed: true })
    expect((await browser.storage.sync.get('onboarding')).onboarding).toEqual(newer)
  })
})
