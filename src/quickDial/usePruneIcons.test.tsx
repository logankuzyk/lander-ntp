import { act, renderHook, waitFor } from '@testing-library/preact'
import { beforeEach, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { unusedSince } from './unusedIcons'
import { usePruneIcons } from './usePruneIcons'

const layoutWith = (...icons: string[]) => ({
  v: 2,
  widgets: icons.map((icon) => ({ id: icon, options: { icon }, type: 'quick-dial' })),
})

beforeEach(() => void fakeBrowser.reset())

it('begins an icon’s day again once a Layout that came after it has used it', async () => {
  await fakeBrowser.storage.sync.set({
    'icon:early000': { data: 'data:image/webp;base64,YQ==', v: 1 },
  })
  const { unmount } = renderHook(() => usePruneIcons(true))
  await waitFor(async () => expect(await unusedSince.getValue()).toHaveProperty('early000'))

  await fakeBrowser.storage.sync.set({ layout: layoutWith('early000') })
  await waitFor(async () => expect(await unusedSince.getValue()).toEqual({}))
  act(() => unmount())
})

it('waits for the page to load, and stops with it', async () => {
  await fakeBrowser.storage.sync.set({ 'icon:early000': { data: '', v: 1 } })
  const { rerender, unmount } = renderHook(({ loaded }) => usePruneIcons(loaded), {
    initialProps: { loaded: false },
  })
  await fakeBrowser.storage.sync.set({ layout: layoutWith() })
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect(await unusedSince.getValue()).toEqual({})

  rerender({ loaded: true })
  await waitFor(async () => expect(await unusedSince.getValue()).toHaveProperty('early000'))
  act(() => unmount())
  await fakeBrowser.storage.sync.set({ layout: layoutWith('early000') })
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect(await unusedSince.getValue()).toHaveProperty('early000')
})
