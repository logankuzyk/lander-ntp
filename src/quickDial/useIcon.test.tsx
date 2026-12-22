import { act, renderHook, waitFor } from '@testing-library/preact'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { iconItem } from './iconStorage'
import { useIcon } from './useIcon'

beforeEach(async () => fakeBrowser.storage.sync.clear())

describe('useIcon', () => {
  it('keeps an icon that arrives while the first read is still under way', async () => {
    const item = iconItem('racing00')
    let answer = () => {}
    const old = await item.read()
    vi.spyOn(item, 'read').mockReturnValue(
      new Promise((resolve) => {
        answer = () => resolve(old)
      }),
    )
    const { result } = renderHook(() => useIcon('racing00'))
    expect(result.current).toBeUndefined()
    await act(async () => {
      await item.setValue({ data: 'data:image/webp;base64,YQ==', v: 1 })
    })
    await waitFor(() => expect(result.current).toBe('data:image/webp;base64,YQ=='))
    await act(async () => answer())
    expect(result.current).toBe('data:image/webp;base64,YQ==')
  })

  it('shows icon data that arrives through sync after the Quick dial is already drawn', async () => {
    const { result } = renderHook(() => useIcon('abcdefgh'))
    await waitFor(() => expect(result.current).toBeNull())

    await act(async () => {
      await iconItem('abcdefgh').setValue({ data: 'data:image/webp;base64,YQ==', v: 1 })
    })

    await waitFor(() => expect(result.current).toBe('data:image/webp;base64,YQ=='))
  })
})
