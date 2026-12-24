import { act, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SYNC_NOW_EVERY_MS, syncClient } from './client'
import { SyncNow } from './SyncNow'

const button = () => screen.getByRole('button', { name: 'Sync now' })

const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })

describe('Sync now', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('syncs, and then rests before it can be pressed again', async () => {
    const syncNow = vi.spyOn(syncClient, 'syncNow').mockResolvedValue('synced')
    render(<SyncNow />)

    fireEvent.click(button())
    await wait(SYNC_NOW_EVERY_MS - 1)
    expect(button().getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(button())
    expect(syncNow).toHaveBeenCalledTimes(1)

    await wait(1)
    expect(button().getAttribute('aria-disabled')).toBe('false')
    fireEvent.click(button())
    expect(syncNow).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says when it could not, until the next try', async () => {
    const syncNow = vi.spyOn(syncClient, 'syncNow').mockResolvedValue('failed')
    render(<SyncNow />)
    fireEvent.click(button())
    await wait(SYNC_NOW_EVERY_MS)
    expect(screen.getByRole('alert').textContent).toContain('Couldn’t sync')

    syncNow.mockResolvedValue('synced')
    fireEvent.click(button())
    await wait(0)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
