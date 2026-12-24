import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { browser } from 'wxt/browser'

import { createFakeBookmarksPort } from '@/bookmarks/fake'
import { device, permissionEvents } from '@/test/permissions'

import { PermissionsSection } from './PermissionsSection'

function draw(props: Parameters<typeof PermissionsSection>[0] = {}) {
  return render(
    <PermissionsSection
      bookmarks={createFakeBookmarksPort()}
      firefox={false}
      locationState="prompt"
      {...props}
    />,
  )
}

afterEach(() => {
  act(cleanup)
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('Permissions section', () => {
  it('updates Bookmarks when access changes outside the section', async () => {
    const bookmarks = createFakeBookmarksPort()
    draw({ bookmarks })
    await screen.findByRole('button', { name: 'Grant Bookmarks' })

    await act(async () => {
      await bookmarks.request()
    })

    expect(await screen.findByRole('button', { name: 'Revoke Bookmarks' })).toBeTruthy()
    act(() => bookmarks.revoke())
    expect(await screen.findByRole('button', { name: 'Grant Bookmarks' })).toBeTruthy()
  })

  it('stops watching Bookmarks when the section closes', () => {
    const stop = vi.fn()
    const bookmarks = { ...createFakeBookmarksPort(), watch: () => stop }
    const view = draw({ bookmarks })

    act(() => view.unmount())

    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('omits Bookmarks when the browser does not support it', () => {
    draw({ bookmarks: createFakeBookmarksPort({ supported: false }) })

    expect(screen.queryByText('Bookmarks')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Grant Bookmarks' })).toBeNull()
  })

  it('keeps Bookmarks ungranted when a successful request is not confirmed by the browser', async () => {
    const bookmarks = createFakeBookmarksPort()
    vi.spyOn(bookmarks, 'request').mockResolvedValue(true)
    draw({ bookmarks })
    const button = await screen.findByRole('button', { name: 'Grant Bookmarks' })

    await act(async () => {
      fireEvent.click(button)
    })

    expect(screen.getByRole('button', { name: 'Grant Bookmarks' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Revoke Bookmarks' })).toBeNull()
    expect(screen.queryByText('Access was denied. Press to try again.')).toBeNull()
  })

  it('explains a rejected Bookmarks grant without changing its state', async () => {
    const bookmarks = createFakeBookmarksPort()
    vi.spyOn(bookmarks, 'request').mockRejectedValue(new Error('request failed'))
    draw({ bookmarks })
    const button = await screen.findByRole('button', { name: 'Grant Bookmarks' })

    fireEvent.click(button)

    const refusal = await screen.findByText('Access was denied. Press to try again.')
    expect(button.getAttribute('aria-describedby')).toBe(refusal.id)
    expect(within(button.closest('li')!).getByText('Not granted')).toBeTruthy()
  })

  it('reads Location permission again after a successful position request without a change event', async () => {
    const here = device('prompt')
    here.getCurrentPosition.mockImplementation((success) => {
      here.status.state = 'granted'
      success({ coords: { latitude: 48.43, longitude: -123.37 } })
    })
    draw({ locationState: undefined })

    fireEvent.click(await screen.findByRole('button', { name: 'Grant Location' }))

    const row = screen.getByText('Location').closest('li')!
    expect(await within(row).findByText('Granted')).toBeTruthy()
    expect(within(row).getByText("Change this in your browser's site settings.")).toBeTruthy()
  })

  it('requests an uncached position with ten seconds to answer', async () => {
    const here = device('prompt')
    draw({ locationState: undefined })

    fireEvent.click(await screen.findByRole('button', { name: 'Grant Location' }))

    expect(here.getCurrentPosition).toHaveBeenCalledWith(
      expect.any(Function),
      expect.any(Function),
      { maximumAge: 0, timeout: 10000 },
    )
  })

  it('removes its Location listener when the section closes', async () => {
    const here = device('prompt')
    const add = vi.spyOn(here.status, 'addEventListener')
    const remove = vi.spyOn(here.status, 'removeEventListener')
    const view = draw({ locationState: undefined })
    await screen.findByRole('button', { name: 'Grant Location' })
    const listener = add.mock.calls.find(([name]) => name === 'change')![1]

    act(() => view.unmount())

    expect(remove).toHaveBeenCalledWith('change', listener)
  })

  it('tells a blocked Location user how to change the permission', async () => {
    device('denied')
    draw({ locationState: undefined })
    const row = screen.getByText('Location').closest('li')!
    await within(row).findByText('Blocked')

    expect(within(row).getByText("Change this in your browser's site settings.")).toBeTruthy()
    expect(within(row).queryByRole('button')).toBeNull()
  })

  it('keeps Firefox consent ungranted when a successful request is not confirmed by the browser', async () => {
    vi.stubEnv('BROWSER', 'firefox')
    permissionEvents()
    const contains = vi.spyOn(browser.permissions, 'contains').mockResolvedValue(false as never)
    vi.spyOn(browser.permissions, 'request').mockResolvedValue(true as never)
    draw({ firefox: true })
    const button = await screen.findByRole('button', { name: 'Grant Weather place' })

    await act(async () => {
      fireEvent.click(button)
    })

    await waitFor(() => expect(contains).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('button', { name: 'Grant Weather place' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Revoke Weather place' })).toBeNull()
    expect(screen.queryByText('Access was denied. Press to try again.')).toBeNull()
  })

  it('updates for Firefox consent granted elsewhere and detaches both consent listeners on close', async () => {
    vi.stubEnv('BROWSER', 'firefox')
    const events = permissionEvents()
    let granted = false
    vi.spyOn(browser.permissions, 'contains').mockImplementation(async () => granted as never)
    const view = draw({ firefox: true })
    await screen.findByRole('button', { name: 'Grant Weather place' })

    granted = true
    act(() => events.fire('onAdded'))

    expect(await screen.findByRole('button', { name: 'Revoke Weather place' })).toBeTruthy()
    act(() => view.unmount())
    expect(events.listening()).toBe(0)
  })
})
