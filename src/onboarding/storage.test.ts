import { describe, expect, it } from 'vitest'
import { browser } from 'wxt/browser'

import { onboardingItem, pendingItem } from './storage'

describe('onboardingItem', () => {
  it('reads a newer synced welcome ahead of the pending local welcome without overwriting it', async () => {
    await pendingItem.setValue({ dismissed: [], welcomed: false })
    const newer = { dismissed: [], v: 2, welcomed: true }
    await browser.storage.sync.set({ onboarding: newer })

    expect(await onboardingItem.getValue()).toMatchObject({ welcomed: true })
    await onboardingItem.setValue({ dismissed: ['layout'], welcomed: true })
    expect((await browser.storage.sync.get('onboarding')).onboarding).toEqual(newer)
  })
})
