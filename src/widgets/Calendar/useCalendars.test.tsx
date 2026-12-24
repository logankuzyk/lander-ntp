import { act, renderHook } from '@testing-library/preact'
import { useState } from 'preact/hooks'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { AccountClient } from '@/account/account'
import { type Entitlement, NO_ENTITLEMENT } from '@/billing/shared/entitlement'
import type { ChosenCalendar } from '@/google/chosen'
import { GoogleClient } from '@/google/client'
import { checkLayout, type Layout, remove } from '@/layout/slots'
import { fakeAccountServer } from '@/test/accountServer'

import { makeEventsPage } from './fixtures'
import { useCalendars } from './useCalendars'

const EMAIL = 'person@example.com'
const PAID: Entitlement = { ...NO_ENTITLEMENT, plan: 'monthly', state: 'active' }
const store = fakeBrowser.storage.local
const flush = () => act(async () => void (await vi.advanceTimersByTimeAsync(1)))
const main = (connection: string) => ({ calendar: 'primary', connection })
const widget = (id: string, calendars?: ChosenCalendar[] | null) => ({
  id,
  options: { later: 'kept', ...(calendars !== undefined && { calendars }) },
  slot: 'top-left',
  type: 'calendar',
})
const layoutOf = (...widgets: unknown[]) => checkLayout({ v: 2, widgets })
const chosenIn = (layout: Layout) =>
  Object.fromEntries(
    layout.widgets.flatMap((one) =>
      one.kind === 'known' ? [[one.placed.id, one.placed.options.calendars]] : [],
    ),
  )

let server: ReturnType<typeof fakeAccountServer>

/** A tab with this Layout, and the account's clients of its own. */
const openTab = async (first: Layout, { readOnly = false } = {}) => {
  const google = new GoogleClient({
    account: new AccountClient({ fetch: server.fetch }),
    openTab: async () => {},
  })
  const commits: Layout[] = []
  const { result } = renderHook(() => {
    const [layout, setLayout] = useState(first)
    const commit = (next: Layout) => {
      commits.push(next)
      setLayout(next)
    }
    useCalendars(layout, { commit, loaded: true, readOnly }, google)
    return { layout, setLayout }
  })
  await flush()
  return { commits, google, result }
}
const lookAgain = async () => {
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  // Once for the list, and once for what the page makes of it.
  await flush()
  await flush()
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubEnv('BROWSER', 'chrome')
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(makeEventsPage([]))),
  )
  server = fakeAccountServer()
  server.setBilling({ entitlement: PAID, preview: false })
  await store.set({
    account: { email: EMAIL, token: 'session' },
    entitlement: { email: EMAIL, entitlement: PAID, preview: false },
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it('asks for nothing while no Calendar is on the page', async () => {
  server.addConnection('home@example.com')
  await openTab(layoutOf({ id: 'clock', options: {}, slot: 'top-left', type: 'clock' }))
  await lookAgain()
  expect(server.requests).toEqual([])
  expect(fetch).not.toHaveBeenCalled()
})

it('writes nothing for the first account, whose main calendar is shown by itself', async () => {
  const { commits, google } = await openTab(layoutOf(widget('one')))
  await google.connect('one')
  server.addConnection('home@example.com')
  await lookAgain()
  expect(google.state.connections).toHaveLength(1)
  expect(commits).toEqual([])
})

it('ticks the main calendar of another account in the Widget it was connected from alone', async () => {
  const home = server.addConnection('home@example.com').id
  const { commits, google, result } = await openTab(
    layoutOf(widget('one'), widget('two', [{ calendar: 'team', connection: home }])),
  )
  await google.connect('one')
  const work = server.addConnection('work@example.com').id
  await lookAgain()
  expect(chosenIn(result.current.layout)).toEqual({
    one: [main(home), main(work)],
    two: [{ calendar: 'team', connection: home }],
  })
  await google.connect('two')
  const third = server.addConnection('third@example.com').id
  await lookAgain()
  expect(chosenIn(result.current.layout)).toMatchObject({
    two: [{ calendar: 'team', connection: home }, main(third)],
  })
  expect(commits).toHaveLength(2)
  // Nothing else of the options has gone.
  expect(result.current.layout.widgets[0]).toMatchObject({ placed: { options: { later: 'kept' } } })
})

it('has one tab of several write it', async () => {
  const home = server.addConnection('home@example.com').id
  const layout = layoutOf(widget('one', [main(home)]))
  const one = await openTab(layout)
  const two = await openTab(layout)
  await one.google.connect('one')
  server.addConnection('work@example.com')
  await lookAgain()
  await flush()
  expect(two.google.state.connections).toHaveLength(2)
  expect(one.commits.length + two.commits.length).toBe(1)
})

it('leaves it to a page that can when this one may not change the Layout', async () => {
  const home = server.addConnection('home@example.com').id
  const { commits, google } = await openTab(layoutOf(widget('one', [main(home)])), {
    readOnly: true,
  })
  await google.connect('one')
  const work = server.addConnection('work@example.com').id
  await lookAgain()
  await google.refresh()
  await flush()
  expect(commits).toEqual([])
  const next = await openTab(layoutOf(widget('one', [main(home)])))
  await flush()
  expect(chosenIn(next.result.current.layout)).toEqual({ one: [main(home), main(work)] })
})

it('writes nothing for a Widget that was removed meanwhile', async () => {
  const home = server.addConnection('home@example.com').id
  const { commits, google } = await openTab(layoutOf(widget('one', [main(home)])))
  await google.connect('gone')
  server.addConnection('work@example.com')
  await lookAgain()
  expect(commits).toEqual([])
})

it('forgets the events once no Widget uses them', async () => {
  server.addConnection('home@example.com')
  const layout = layoutOf(widget('one'))
  const { google, result } = await openTab(layout)
  const { eventsKey } = await import('@/google/chosen')
  const key = eventsKey(EMAIL, null, google.state.connections!)
  await google.events.set(key, { data: { behind: {}, events: [] }, fetchedAt: Date.now() })
  await flush()
  expect(await google.events.get(key)).not.toBeNull()
  const removed = remove({ layout, readOnly: false }, 'one')
  act(() => {
    if (removed.ok) result.current.setLayout(removed.layout)
  })
  await flush()
  expect(await google.events.get(key)).toBeNull()
})
