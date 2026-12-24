import { act, renderHook, waitFor } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { account } from './account'
import { useSignedIn } from './useSignedIn'

const signIn = () =>
  fakeBrowser.storage.local.set({ account: { email: 'person@example.com', token: 'token' } })

afterEach(() => vi.restoreAllMocks())

describe('useSignedIn', () => {
  it('is not known at first, then follows a sign-in and a sign-out in another tab', async () => {
    const { result } = renderHook(() => useSignedIn())
    expect(result.current).toBeNull()
    await waitFor(() => expect(result.current).toBe(false))

    await act(signIn)
    await waitFor(() => expect(result.current).toBe(true))

    await act(() => fakeBrowser.storage.local.remove('account'))
    await waitFor(() => expect(result.current).toBe(false))
  })

  it('counts a device that waits for a place, which has no session to sync with', async () => {
    vi.spyOn(account, 'session').mockResolvedValue(null)
    vi.spyOn(account, 'state', 'get').mockReturnValue({
      devices: [],
      email: 'person@example.com',
      notice: 'none',
      status: 'pending-device',
    })
    const { result } = renderHook(() => useSignedIn())

    await waitFor(() => expect(result.current).toBe(true))
  })
})
