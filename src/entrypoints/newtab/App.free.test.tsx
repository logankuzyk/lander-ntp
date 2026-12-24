import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { NO_ENTITLEMENT } from '@/billing/shared/entitlement'
import { fakeAccountServer } from '@/test/accountServer'
import { PAGE_SEEDS, seedPage } from '@/test/seed'

import { App } from './App'

const email = 'person@example.com'

afterEach(() => {
  act(cleanup)
  vi.unstubAllGlobals()
})

/**
 * The page and its requests from before own photos could be the background: whoever is offered
 * nothing may see no change. Update this snapshot only for a change to the rest of the page.
 */
it.each(['signed out', 'a free account'])(
  'is as it was for %s, with the Offer closed',
  async (who) => {
    const server = fakeAccountServer()
    const others: string[] = []
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (new URL(input).pathname.startsWith('/v1/')) return server.fetch(input, init)
      others.push(input)
      throw new TypeError('No network')
    })
    await seedPage(PAGE_SEEDS.settledInstall)
    if (who === 'a free account') {
      await fakeBrowser.storage.local.set({
        account: { email, token: 'token' },
        entitlement: { email, entitlement: NO_ENTITLEMENT, preview: false },
        'sync-choice': { email, state: 'complete', v: 1 },
      })
    }
    const { container } = render(<App />)
    await waitFor(() => expect(container.querySelector('.background__full')).toBeTruthy())
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    const read = () => [server.of('GET', '/').map(({ path }) => path), others]
    const before = read()
    const parts = () =>
      ['.background', '.credit', '.controls', '.photo-info', '#settings-section'].map((part) =>
        container.querySelector(part)?.outerHTML.replace(/P\d+-\d+/g, 'id'),
      )
    const page = parts()
    fireEvent.click(screen.getByRole('button', { name: /photo details/i }))
    const details = parts()[3]
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    await screen.findByRole('switch', { name: 'Favourites only' })
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect({ after: read(), before, details, page, settings: parts()[4] }).toMatchSnapshot()
  },
)
