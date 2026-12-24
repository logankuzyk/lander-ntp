import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { account } from '@/account/account'
import { type Entitlement, NO_ENTITLEMENT } from '@/billing/shared/entitlement'
import { eventsKey } from '@/google/chosen'
import { makeConnection } from '@/google/fake'
import { PAGE_SEEDS, seedPage } from '@/test/seed'
import { makeTimedEvent } from '@/widgets/Calendar/CalendarStory'

import { App } from './App'

const EMAIL = 'person@example.com'
const PAID: Entitlement = { ...NO_ENTITLEMENT, plan: 'yearly', state: 'active' }
const layout = {
  v: 2,
  widgets: [{ id: 'calendar', options: {}, slot: 'top-left', type: 'calendar' }],
}
const store = fakeBrowser.storage.local
const setup = (words: string) => screen.findByRole('button', { name: `Google Calendar, ${words}` })

/** A browser that is signed in and has read the calendar before, as a tab finds it. */
const signIn = async (entitlement: Entitlement) => {
  const start = Date.now() + 5 * 60_000
  const events = [makeTimedEvent('Planning', start, start + 60_000)]
  await store.set({
    account: { email: EMAIL, token: 'session' },
    calendarEvents: {
      email: EMAIL,
      readings: {
        [eventsKey(EMAIL, null, [makeConnection()])]: {
          data: { behind: {}, events },
          fetchedAt: Date.now() - 60 * 60_000,
        },
      },
    },
    entitlement: { email: EMAIL, entitlement, preview: false },
    googleConnections: {
      connections: [{ account: EMAIL, created: '', id: 'home', needsReconnect: false }],
      email: EMAIL,
      readAt: Date.now(),
      refused: {},
      restored: {},
      rev: 0,
    },
  })
}

beforeEach(async () => {
  vi.stubEnv('BROWSER', 'chrome')
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
  await seedPage({ ...PAGE_SEEDS.addMenuOpen, layout })
  // The page's one account client still has who the last test signed in.
  await account.refresh()
})
// The stand-in for the network stays: the page is still there when this runs.
afterEach(() => void vi.unstubAllEnvs())

it('has the events of the last read at once and offline', async () => {
  await signIn(PAID)
  render(<App />)
  expect(await screen.findByRole('link', { name: 'Planning' })).toBeTruthy()
})

it('takes the events away when the account lapses, and brings them back when it pays', async () => {
  await signIn(PAID)
  render(<App />)
  await screen.findByRole('link', { name: 'Planning' })
  const plan = (entitlement: Entitlement) =>
    act(() => store.set({ entitlement: { email: EMAIL, entitlement, preview: false } }))
  await plan({ ...PAID, endedAt: new Date().toISOString(), state: 'ended' })
  expect(await setup('Needs Lander Plus')).toBeTruthy()
  expect(screen.queryByText('Planning')).toBeNull()
  await plan(PAID)
  expect(await screen.findByRole('link', { name: 'Planning' })).toBeTruthy()
})

it('takes them away when this browser signs out', async () => {
  await signIn(PAID)
  render(<App />)
  await screen.findByRole('link', { name: 'Planning' })
  await act(() => store.set({ account: null }))
  expect(await setup('Sign in to Lander')).toBeTruthy()
  await waitFor(async () => expect((await store.get('calendarEvents')).calendarEvents).toBeFalsy())
})

it('opens signing in from the page and from the settings', async () => {
  render(<App />)
  const giveUp = async () => {
    const field = await screen.findByRole('textbox', { name: 'Email' })
    fireEvent.click(within(field.closest('dialog')!).getByRole('button', { name: 'Close' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel sign-in' }))
    await waitFor(() => expect(document.querySelector('dialog')).toBeNull())
  }
  fireEvent.click(await setup('Sign in to Lander'))
  await giveUp()

  fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
  const panel = within(screen.getByRole('dialog', { name: 'Settings' }))
  fireEvent.click(panel.getByRole('tab', { name: 'Widgets' }))
  fireEvent.click(panel.getByRole('button', { name: /^Google Calendar/ }))
  fireEvent.click(await panel.findByRole('button', { name: 'Sign in to Lander' }))
  await giveUp()
})
