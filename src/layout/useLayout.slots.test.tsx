import { act, renderHook, waitFor } from '@testing-library/preact'
import { expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { DEFAULT_SETTINGS } from '@/settings/schema'

import { setOptions } from './slots'
import { useLayout } from './useLayout'

it('converts cells on read and saves version 2 only on the first change', async () => {
  const raw = {
    future: 'kept',
    v: 1,
    widgets: [
      { col: 5, h: 2, id: 'clock000', options: { future: 7 }, row: 4, type: 'clock', w: 4 },
    ],
  }
  await fakeBrowser.storage.sync.set({ layout: raw, settings: DEFAULT_SETTINGS })
  const write = vi.spyOn(fakeBrowser.storage.sync, 'set')
  const { result } = renderHook(() => useLayout(DEFAULT_SETTINGS))
  await waitFor(() => expect(result.current.loaded).toBe(true))
  expect(result.current.layout.widgets[0]).toMatchObject({
    kind: 'known',
    placed: { id: 'clock000', slot: 'middle-centre' },
  })
  expect(write).not.toHaveBeenCalled()
  const changed = setOptions({ layout: result.current.layout }, 'clock000', { showDate: true })
  if (!changed.ok) throw new Error(changed.reason)
  await act(async () => {
    await result.current.commit(changed.layout)
  })
  expect(await fakeBrowser.storage.sync.get(null)).toEqual({
    layout: {
      future: 'kept',
      v: 2,
      widgets: [
        {
          id: 'clock000',
          options: { future: 7, showDate: true },
          slot: 'middle-centre',
          type: 'clock',
        },
      ],
    },
    settings: DEFAULT_SETTINGS,
  })
  write.mockRestore()
})
