import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { billingWords } from '@/billing/copy'
import { type Entitlement, NO_ENTITLEMENT } from '@/billing/shared/entitlement'
import { COPY } from '@/onboarding/copy'
import { recordInstall } from '@/onboarding/install'
import { onboardingItem } from '@/onboarding/storage'
import { manifestCache } from '@/photos/storage'
import { fakeAccountServer } from '@/test/accountServer'
import { PAGE_SEEDS, seedPage } from '@/test/seed'

import { App } from './App'

// The note about Lander Plus, with the news as it ships, over what is really stored: the account,
// its plan and the photo manifest with the Offer in it.

const EMAIL = 'person@example.com'
const PAID: Entitlement = { ...NO_ENTITLEMENT, plan: 'yearly', state: 'active' }
const PLANS = {
  complimentary: { ...PAID, plan: 'complimentary' },
  ended: { ...PAID, endedAt: '2026-12-01T00:00:00.000Z', state: 'ended' },
  none: NO_ENTITLEMENT,
  paid: PAID,
  'past due': { ...PAID, state: 'past_due' },
} satisfies Record<string, Entitlement>
const SEEN = PAGE_SEEDS.plusNews.onboarding.dismissed

let server: ReturnType<typeof fakeAccountServer>

/** Long enough for a note that is coming to have come. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)))
const gear = () => screen.getByRole('button', { name: 'Settings' })
const title = billingWords('news.title')
const note = () => screen.queryByText(title)
const findNote = async () => (await screen.findByText(title)).closest<HTMLElement>('.callout')!
const pressIn = (element: HTMLElement, name: string) =>
  fireEvent.click(within(element).getByRole('button', { name }))
const dismissed = async () => (await onboardingItem.getValue())?.dismissed

const setOffer = async (open: boolean) => {
  const cached = await manifestCache.getValue()
  await manifestCache.setValue({ ...cached!, data: { ...cached!.data, paid: { chrome: open } } })
}
const setPlan = (entitlement: Entitlement | null, preview = false) => {
  server.setBilling({ entitlement: entitlement ?? NO_ENTITLEMENT, preview })
  return fakeBrowser.storage.local.set({
    entitlement: entitlement && { email: EMAIL, entitlement, preview },
  })
}
/** Signed in, and past the first sign-in. */
const signIn = () =>
  fakeBrowser.storage.local.set({
    account: { email: EMAIL, token: 'token' },
    'sync-choice': { email: EMAIL, state: 'complete', v: 1 },
  })

/** Someone who may see the note, unless told otherwise. */
const seed = async ({
  dismissed: ids = SEEN,
  offer = true,
  plan = NO_ENTITLEMENT as Entitlement,
  preview = false,
  signedIn = true,
} = {}) => {
  await seedPage({ onboarding: { dismissed: ids, welcomed: true } })
  await setOffer(offer)
  if (!signedIn) return
  await setPlan(plan, preview)
  await signIn()
}
const drawPage = async () => {
  const view = render(<App />)
  await waitFor(() => expect(view.container.querySelector('.slots')).not.toBeNull())
  await settle()
  return view
}

beforeEach(() => {
  server = fakeAccountServer()
  vi.stubEnv('BROWSER', 'chrome')
  vi.stubGlobal('fetch', vi.fn(server.fetch))
  vi.stubGlobal('innerWidth', 1440)
  vi.stubGlobal('innerHeight', 900)
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  // The test DOM has no layout: everything is drawn where the Settings button is.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(1376, 834, 40, 40),
  )
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(256)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(140)
})

afterEach(() => {
  act(cleanup)
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute('style')
})

describe('who sees the note about Lander Plus', () => {
  it.each(
    (Object.keys(PLANS) as (keyof typeof PLANS)[]).flatMap((plan) =>
      [false, true].flatMap((offer) =>
        [false, true].map((preview) => ({
          offer,
          plan,
          preview,
          sees: (plan === 'none' || plan === 'ended') && (offer || preview),
        })),
      ),
    ),
  )('signed in: %j', async ({ offer, plan, preview, sees }) => {
    await seed({ offer, plan: PLANS[plan], preview })
    await drawPage()

    expect(note() !== null).toBe(sees)
    expect(await dismissed()).toEqual(SEEN)
  })

  it.each([false, true])('nobody signed out, with the Offer open: %s', async (offer) => {
    await seed({ offer, signedIn: false })
    const { container } = await drawPage()

    expect(container.querySelector('.callout')).toBeNull()
    expect(await dismissed()).toEqual(SEEN)
  })

  it('nobody whose plan is not known yet', async () => {
    await seed()
    await setPlan(null)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    await drawPage()

    expect(note()).toBeNull()
    expect(await dismissed()).toEqual(SEEN)
  })

  it('never someone who signs in on an open page and has paid, not even for a moment', async () => {
    await seed({ signedIn: false })
    await drawPage()
    let drawn = false
    const observer = new MutationObserver(() => {
      drawn ||= note() !== null
    })
    observer.observe(document.body, { childList: true, subtree: true })
    server.setBilling({ entitlement: PAID, preview: false })
    await act(signIn)
    await waitFor(async () =>
      expect(await fakeBrowser.storage.local.get('entitlement')).toMatchObject({
        entitlement: { entitlement: PAID },
      }),
    )
    await settle()
    observer.disconnect()

    expect(drawn).toBe(false)
  })

  it('someone who signs in on an open page without a plan', async () => {
    await seed({ signedIn: false })
    await drawPage()
    await act(signIn)

    expect(await findNote()).toBeTruthy()
  })
})

describe('the note about Lander Plus', () => {
  it('is at the Settings button, takes no focus, and makes no request of its own', async () => {
    const paths = () => server.requests.map(({ method, path }) => `${method} ${path}`)
    await seed({ offer: false })
    const dark = await drawPage()
    const before = paths()
    act(dark.unmount)
    fakeBrowser.reset()
    server = fakeAccountServer()
    vi.stubGlobal('fetch', vi.fn(server.fetch))
    await seed()
    await drawPage()

    const shown = await findNote()
    expect(shown.getAttribute('role')).toBe('note')
    expect(shown.dataset.side).toBe('above')
    expect(within(shown).getByText(billingWords('news.body'))).toBeTruthy()
    expect(shown.contains(document.activeElement)).toBe(false)
    expect(before).not.toEqual([])
    expect(paths()).toEqual(before)
  })

  it('opens the upgrade dialog, is seen from then on, and leaves focus on Settings', async () => {
    await seed()
    const { unmount } = await drawPage()
    const set = vi.spyOn(fakeBrowser.storage.sync, 'set')
    pressIn(await findNote(), billingWords('news.action'))

    const dialog = await screen.findByRole('dialog', { name: 'Lander Plus' })
    expect(dialog.contains(document.activeElement)).toBe(true)
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull()
    await waitFor(async () => expect(await dismissed()).toEqual([...SEEN, 'lander-plus']))
    expect(note()).toBeNull()
    // What the browser does with Escape in a dialog.
    fireEvent(dialog, new Event('cancel', { cancelable: true }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(gear())
    expect(set.mock.calls.map(([items]) => Object.keys(items))).toEqual([['onboarding']])

    act(unmount)
    await drawPage()
    expect(note()).toBeNull()
  })

  it('is dismissed for good, in one write that the account gets too', async () => {
    await seed()
    const { unmount } = await drawPage()
    const set = vi.spyOn(fakeBrowser.storage.sync, 'set')
    pressIn(await findNote(), COPY['callout.dismiss'])

    await waitFor(async () => expect(await dismissed()).toEqual([...SEEN, 'lander-plus']))
    expect(note()).toBeNull()
    expect(document.activeElement).toBe(gear())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(set.mock.calls.map(([items]) => Object.keys(items))).toEqual([['onboarding']])
    await waitFor(
      () =>
        expect(server.items.onboarding?.value).toMatchObject({
          dismissed: expect.arrayContaining(['lander-plus']),
        }),
      { timeout: 3000 },
    )

    act(unmount)
    await drawPage()
    expect(note()).toBeNull()
  })

  it('goes from every tab once dismissed in one', async () => {
    await seed()
    const first = await drawPage()
    await drawPage()
    expect(screen.getAllByText(title)).toHaveLength(2)
    const set = vi.spyOn(fakeBrowser.storage.sync, 'set')

    pressIn(first.container.querySelector<HTMLElement>('.callout')!, COPY['callout.dismiss'])

    await waitFor(() => expect(note()).toBeNull())
    await settle()
    expect(await dismissed()).toEqual([...SEEN, 'lander-plus'])
    expect(set.mock.calls.map(([items]) => Object.keys(items))).toEqual([['onboarding']])
  })

  it('goes when the Offer closes, is not counted as seen, and comes when it is open again', async () => {
    await seed()
    const { unmount } = await drawPage()
    await findNote()

    await act(() => setOffer(false))
    await waitFor(() => expect(note()).toBeNull())
    await settle()
    expect(await dismissed()).toEqual(SEEN)

    act(unmount)
    await drawPage()
    expect(note()).toBeNull()
    // The day it opens again, on a page that is there already.
    await act(() => setOffer(true))
    expect(await findNote()).toBeTruthy()
  })

  it.each([
    ['who has paid meanwhile', () => setPlan(PAID)],
    ['who signs out', () => fakeBrowser.storage.local.remove('account')],
  ])('goes for someone %s, and is not counted as seen', async (_, change) => {
    await seed()
    await drawPage()
    await findNote()

    await act(change)
    await waitFor(() => expect(note()).toBeNull())
    await settle()
    expect(await dismissed()).toEqual(SEEN)
  })
})

describe('the note about Lander Plus and the rest of the onboarding', () => {
  it('comes on a later page than the note about the Layout', async () => {
    await seed({ dismissed: [] })
    const { unmount } = await drawPage()
    const layout = (await screen.findByText(COPY['news-layout.title'])).closest<HTMLElement>(
      '.callout',
    )!
    expect(note()).toBeNull()
    pressIn(layout, COPY['callout.dismiss'])
    await waitFor(async () => expect(await dismissed()).toContain('layout'))
    await settle()
    expect(note()).toBeNull()

    act(unmount)
    await drawPage()
    expect(await findNote()).toBeTruthy()
  })

  it.each(['install', 'update'])(
    'is still to come for an %s from while the Offer was closed',
    async (reason) => {
      await seedPage()
      await setOffer(false)
      await recordInstall(reason)
      const { unmount } = await drawPage()
      if (reason === 'install')
        fireEvent.click(screen.getByRole('button', { name: COPY['welcome.close'] }))
      else pressIn(screen.getByRole('note'), COPY['callout.dismiss'])
      await settle()
      expect(await dismissed()).not.toContain('lander-plus')
      act(unmount)

      await setOffer(true)
      await setPlan(NO_ENTITLEMENT)
      await signIn()
      await drawPage()
      expect(await findNote()).toBeTruthy()
    },
  )

  it.each([false, true])(
    'does not hold back the sign-in invite, with the Offer open: %s',
    async (offer) => {
      await seedPage({
        invitePending: true,
        onboarding: { dismissed: ['layout', 'accounts'], welcomed: true },
      })
      await setOffer(offer)
      await drawPage()

      expect(await screen.findByText(COPY['sign-in-invite.title'])).toBeTruthy()
      expect(note()).toBeNull()
    },
  )
})
