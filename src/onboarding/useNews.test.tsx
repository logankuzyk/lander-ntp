import { act, renderHook, waitFor } from '@testing-library/preact'
import { describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { NO_ENTITLEMENT } from '@/billing/shared/entitlement'
import { DEFAULT_SETTINGS } from '@/settings/schema'
import { BillingTestProvider } from '@/test/renderWithBilling'

import type { CalloutInfo } from './callouts'
import type { Onboarding } from './storage'
import { useNews } from './useNews'

// These bring their own news, so that they do not change with what is announced.
const news = vi.hoisted(() => ({ current: [] as CalloutInfo[] }))
vi.mock('./callouts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./callouts')>()),
  get NEWS() {
    return news.current
  },
}))

const FIRST: CalloutInfo = { body: 'One.', id: 'first', target: 'edit', title: 'First' }
const SECOND: CalloutInfo = { body: 'Two.', id: 'second', target: 'add', title: 'Second' }

const seen = (...dismissed: string[]): Onboarding => ({ dismissed, welcomed: true })

const OFFERED: CalloutInfo = { ...FIRST, id: 'offered', offered: true }

/** Long enough for the availability check to have answered. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

describe('useNews', () => {
  it('shows the first one not yet dismissed, once the welcome has been answered', async () => {
    news.current = [FIRST, SECOND]

    const { result } = renderHook(() => useNews(seen(), DEFAULT_SETTINGS))
    const welcoming = renderHook(() =>
      useNews({ dismissed: [], welcomed: false }, DEFAULT_SETTINGS),
    )

    await waitFor(() => expect(result.current?.id).toBe('first'))
    expect(welcoming.result.current).toBeNull()
  })

  it('goes on to the next once one is dismissed', async () => {
    news.current = [FIRST, SECOND]

    const { result } = renderHook(() => useNews(seen('first'), DEFAULT_SETTINGS))

    await waitFor(() => expect(result.current?.id).toBe('second'))
  })

  it('is not troubled by dismissed ids that no entry has, such as the removed weather one', async () => {
    news.current = [FIRST]

    const { result } = renderHook(() => useNews(seen('weather'), DEFAULT_SETTINGS))

    await waitFor(() => expect(result.current?.id).toBe('first'))
  })

  it('shows nothing when everything has been seen, ids it does not know included', async () => {
    news.current = [FIRST]

    const { result } = renderHook(() => useNews(seen('weather', 'first'), DEFAULT_SETTINGS))

    await settle()
    expect(result.current).toBeNull()
  })

  it('shows nothing while there is no news at all', async () => {
    news.current = []

    const { result } = renderHook(() => useNews(seen(), DEFAULT_SETTINGS))

    await settle()
    expect(result.current).toBeNull()
  })

  it('skips one with nothing left to point out', async () => {
    news.current = [{ ...FIRST, relevant: () => false }, SECOND]

    const { result } = renderHook(() => useNews(seen(), DEFAULT_SETTINGS))

    await waitFor(() => expect(result.current?.id).toBe('second'))
  })

  it('keeps the next for a later page load when one is dismissed on this one', async () => {
    news.current = [FIRST, SECOND]

    const { rerender, result } = renderHook(
      (record: Onboarding) => useNews(record, DEFAULT_SETTINGS),
      { initialProps: seen() },
    )
    await waitFor(() => expect(result.current?.id).toBe('first'))
    rerender(seen('first'))
    await settle()
    expect(result.current).toBeNull()

    const later = renderHook(() => useNews(seen('first'), DEFAULT_SETTINGS))
    await waitFor(() => expect(later.result.current?.id).toBe('second'))
  })

  it('shows one for someone signed out to them alone, and passes it over for anyone else', async () => {
    news.current = [{ ...FIRST, signedOut: true }, SECOND]

    const out = renderHook(() => useNews(seen(), DEFAULT_SETTINGS))
    await waitFor(() => expect(out.result.current?.id).toBe('first'))
    out.unmount()

    await fakeBrowser.storage.local.set({
      account: { email: 'person@example.com', token: 'token' },
    })
    const signedIn = renderHook(() => useNews(seen(), DEFAULT_SETTINGS))
    await waitFor(() => expect(signedIn.result.current?.id).toBe('second'))
  })

  it('takes one for someone signed out away when they sign in, in this tab or another', async () => {
    news.current = [{ ...FIRST, signedOut: true }]

    const { result } = renderHook(() => useNews(seen(), DEFAULT_SETTINGS))
    await waitFor(() => expect(result.current?.id).toBe('first'))

    await act(() =>
      fakeBrowser.storage.local.set({ account: { email: 'person@example.com', token: 'token' } }),
    )
    await waitFor(() => expect(result.current).toBeNull())
  })

  it('holds the others back while one is unavailable, so they keep their order', async () => {
    news.current = [{ ...FIRST, available: () => Promise.resolve(false) }, SECOND]

    const { result } = renderHook(() => useNews(seen(), DEFAULT_SETTINGS))

    await settle()
    expect(result.current).toBeNull()
  })

  describe('with one about the offer', () => {
    /** Signed in without a plan; `isOpen` can be changed while the page is there. */
    const draw = (isOpen: boolean, record = seen()) => {
      const offer = { current: isOpen }
      const view = renderHook((onboarding: Onboarding) => useNews(onboarding, DEFAULT_SETTINGS), {
        initialProps: record,
        wrapper: ({ children }) => (
          <BillingTestProvider entitlement={NO_ENTITLEMENT} offer={offer.current} signedIn>
            {children}
          </BillingTestProvider>
        ),
      })
      return {
        ...view,
        open: (next: boolean, onboarding = record) => {
          offer.current = next
          view.rerender(onboarding)
        },
      }
    }

    it.each([
      ['before', [OFFERED, SECOND]],
      ['after', [SECOND, OFFERED]],
    ])('holds nothing back while the Offer is closed, %s another', async (_, entries) => {
      news.current = entries

      const { result } = draw(false)
      await waitFor(() => expect(result.current?.id).toBe('second'))
    })

    it.each([
      ['before', [OFFERED, SECOND], ['offered', 'second']],
      ['after', [SECOND, OFFERED], ['second', 'offered']],
    ])('shows both in order while it is open, %s another', async (_, entries, order) => {
      news.current = entries

      const first = draw(true)
      await waitFor(() => expect(first.result.current?.id).toBe(order[0]))
      first.open(true, seen(order[0]!))
      await settle()
      expect(first.result.current).toBeNull()
      first.unmount()

      const later = draw(true, seen(order[0]!))
      await waitFor(() => expect(later.result.current?.id).toBe(order[1]))
    })

    it('leaves the one that is up when the Offer opens for one before it', async () => {
      news.current = [OFFERED, SECOND]

      const { open, result } = draw(false)
      await waitFor(() => expect(result.current?.id).toBe('second'))
      open(true)
      await settle()
      expect(result.current?.id).toBe('second')
    })

    it('takes it away when the Offer closes, with no other in its place on this page', async () => {
      news.current = [OFFERED, SECOND]

      const { open, result } = draw(true)
      await waitFor(() => expect(result.current?.id).toBe('offered'))
      open(false)
      await settle()
      expect(result.current).toBeNull()
    })
  })
})
