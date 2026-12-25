// First, as what is imported after it looks for a page.
import './pageDom.js'

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { h } from 'preact'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { account } from '../src/account/account.js'
import accountConfig from '../src/account/config.js'
import { App } from '../src/entrypoints/newtab/App.js'
import { layoutItem } from '../src/layout/storage.js'
import { manifestCache } from '../src/photos/storage.js'
import { fakeCaches } from '../src/test/fakeCaches.js'
import { PAGE_SEEDS, seedPage } from '../src/test/seed.js'
import {
  codeFor,
  EMAIL,
  makeDevice,
  makeNetwork,
  makeServer,
  pass,
  quiet,
  type Server,
  stopClock,
} from './devices.js'
import { fakeGoogleApi } from './googleApi.js'
import { takeErrors } from './logs.js'
import { buy, end, pay, refund } from './stripe.js'

// The whole page as a person has it, against the real server: what it shows and says as an account
// pays and lapses.

let server: Server
let network: ReturnType<typeof makeNetwork>

beforeEach(async () => {
  stopClock('2027-01-04T09:00:00.000Z')
  vi.stubEnv('BROWSER', 'chrome')
  vi.stubGlobal('caches', fakeCaches())
  vi.stubGlobal('innerWidth', 1440)
  vi.stubGlobal('innerHeight', 900)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:')
  vi.spyOn(URL, 'revokeObjectURL').mockReturnValue()
  fakeGoogleApi()
  await seedPage(PAGE_SEEDS.addMenuAtLimit)
})
afterEach(async () => {
  // Before the server goes, and the network that the page has.
  act(cleanup)
  fakeBrowser.reset()
  // The next page has the same account client.
  await account.refresh()
  vi.unstubAllEnvs()
})

/** Opens the page in a browser of its own. All it asks of Lander's server goes to `server`. */
async function openPage(options: Parameters<typeof makeServer>[0] = {}) {
  server = await makeServer({
    billing: true,
    google: true,
    photos: true,
    selling: true,
    ...options,
  })
  network = makeNetwork(server)
  const elsewhere = globalThis.fetch
  vi.stubGlobal('fetch', async (address: string, init?: RequestInit) => {
    const { origin } = new URL(String(address))
    if (origin === new URL(accountConfig.serverUrl).origin) return network.send(address, init)
    if (/^https:\/\/(127|localhost|www\.googleapis\.com)|^http:\/\/127/.test(String(address)))
      return elsewhere(address, init)
    throw new TypeError('Failed to fetch')
  })
  render(h(App, {}))
  await screen.findByRole('button', { name: 'Edit' })
}

const settled = async () => {
  await act(() => quiet(server))
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
}
const press = async (name: RegExp | string, role = 'button') => {
  await act(async () => void fireEvent.click(await screen.findByRole(role, { name })))
}
/** Comes back to the tab a minute later. */
const look = async () => {
  pass(1)
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
  await settled()
}
const offer = async (chrome: boolean) => {
  const kept = await manifestCache.getValue()
  await act(() => manifestCache.setValue({ ...kept!, data: { ...kept!.data, paid: { chrome } } }))
}
const type = async (label: string, value: string) => {
  const input = await screen.findByLabelText(label)
  await act(async () => void fireEvent.input(input, { target: { value } }))
  await act(async () => void fireEvent.submit(input.closest('form')!))
  await settled()
}
/** Signs in as a person does, and leaves the settings open at Account. */
async function signIn() {
  await press('Settings')
  await press(/^Account/, 'tab')
  await press('Sign in')
  await type('Email', EMAIL)
  await type('Code', codeFor(server, EMAIL))
}
/** The Add menu's note and the names in it. The settings are closed for it. */
async function openAddMenu() {
  if (screen.queryByRole('button', { name: 'Close settings' })) await press('Close settings')
  if (screen.queryByRole('button', { name: 'Edit' })) await press('Edit')
  if (!screen.queryByRole('menu')) await press('Add')
  const items = within(screen.getByRole('menu')).getAllByRole('menuitem')
  return {
    canAdd: items.some((item) => item.getAttribute('aria-disabled') !== 'true'),
    names: items.map(({ textContent }) => textContent),
  }
}
/** All that a person sees or hears of the page. */
const said = () => {
  const names = [...document.querySelectorAll('*')].flatMap((element) =>
    ['alt', 'aria-label', 'placeholder', 'title'].map((name) => element.getAttribute(name) ?? ''),
  )
  return `${document.body.textContent} ${names.join(' ')}`
}
const widgets = async () => (await layoutItem.getValue())?.widgets.length

const PLUS = /lander plus|\bupgrade\b|stripe|subscription|your plan/i
const TABS = [/^Background/, /^Widgets/, /^General/, /^Permissions/, /^Account/]

/** Someone who has not seen the note about Lander Plus. */
const seedUnseen = () => {
  const { onboarding, ...seed } = PAGE_SEEDS.addMenuAtLimit
  const dismissed = onboarding.dismissed.filter((id) => id !== 'lander-plus')
  return seedPage({ ...seed, onboarding: { ...onboarding, dismissed } })
}

it('names Lander Plus nowhere to a free account while it is not on offer', async () => {
  await seedUnseen()
  await openPage({ selling: false })
  await signIn()
  await look()
  expect(screen.getByText(EMAIL)).toBeTruthy()
  const seen: string[] = []
  for (const tab of TABS) {
    await press(tab, 'tab')
    await settled()
    seen.push(said())
  }
  expect(screen.getAllByRole('tab')).toHaveLength(TABS.length)
  const menu = await openAddMenu()
  expect(menu.canAdd).toBe(false)
  expect(menu.names.join()).not.toMatch(/calendar/i)
  seen.push(said())
  for (const text of seen) expect(text).not.toMatch(PLUS)
  expect(document.querySelector('.own-photos')).toBeNull()
  // Nor does the server, which was asked for nothing of it.
  expect(network.answers.length).toBeGreaterThan(3)
  for (const answer of network.answers) expect(answer).not.toMatch(PLUS)
  expect(network.requests.filter(({ path }) => /billing|google|photos/.test(path))).toEqual([])
  // The menu that is still open would have said so.
  await offer(true)
  await settled()
  expect(said()).toMatch(PLUS)
})

it('goes from a full page through the upgrade to a ninth Widget, on another device too', async () => {
  await openPage()
  await offer(true)
  await signIn()
  pass(13)
  const other = makeDevice(server)
  await other.signIn()
  expect((await openAddMenu()).canAdd).toBe(false)
  await press('Upgrade')
  vi.spyOn(server.stripe, 'createCheckoutSession').mockImplementationOnce(async (params, key) => {
    server.stripe.sessions.push({ idempotencyKey: key, params })
    return { url: 'https://checkout.stripe.com/c/pay' }
  })
  await press('Continue to Stripe')
  await settled()
  expect(screen.getByText('Stripe’s page is open in another tab.')).toBeTruthy()
  await pay(server, 'yearly')
  await look()
  expect(screen.getByText('Lander Plus is ready. You can now use:')).toBeTruthy()
  await press('Close')

  const menu = await openAddMenu()
  expect(menu.canAdd).toBe(true)
  expect(menu.names.join()).toMatch(/Google Calendar/)
  network.requests.length = 0
  await act(async () => void fireEvent.click(screen.getByRole('menuitem', { name: /^Clock/ })))
  await waitFor(async () => expect(await widgets()).toBe(9))
  await waitFor(
    () => expect(network.requests).toContainEqual({ method: 'PUT', path: '/v1/sync/layout' }),
    { timeout: 3000 },
  )
  await settled()
  await other.view()
  expect(((await other.page()).layout as { widgets: unknown[] }).widgets).toHaveLength(9)
})

it('keeps every feature of an account that pays while nothing is on offer, until it ends', async () => {
  await openPage()
  const other = makeDevice(server)
  await other.signIn()
  const subscription = await buy(other)
  pass(13)
  await signIn()
  await server.restart({ billing: { ...server.config().billing!, sellingEnabled: false } })
  await look()
  expect(screen.getByText('Lander Plus, paid yearly')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Manage subscription' })).toBeTruthy()
  expect(screen.getByText('Up to 10 devices')).toBeTruthy()
  await press(/^Background/, 'tab')
  await screen.findByText('0 of 100')
  const input = document.querySelector<HTMLInputElement>('.own-photos input[type="file"]')!
  Object.defineProperty(input, 'files', { value: [new File(['a'], 'one.jpg')] })
  await act(async () => void fireEvent.change(input))
  await screen.findByText('1 of 100')
  const menu = await openAddMenu()
  expect(menu.canAdd).toBe(true)
  expect(menu.names.join()).toMatch(/Google Calendar/)
  await act(async () => void fireEvent.click(screen.getByRole('menuitem', { name: /^Clock/ })))
  await waitFor(async () => expect(await widgets()).toBe(9))
  expect(said()).not.toMatch(/\bupgrade\b/i)

  await end(server, subscription)
  await look()
  expect((await openAddMenu()).canAdd).toBe(false)
  expect(screen.getByText(/^Your plan ended, so adding stops at 8 widgets\./)).toBeTruthy()
  expect(await widgets()).toBe(9)
  await press('Settings')
  await press(/^Background/, 'tab')
  expect(await screen.findByRole('button', { name: 'Delete your photo 1 of 1' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Add photos' })).toBeNull()
  await press(/^Account/, 'tab')
  expect(screen.getByText(/^Your plan ended on /)).toBeTruthy()
  expect(said()).not.toMatch(/\bupgrade\b/i)
})

it('says how many devices to sign out to one that comes after a Lapse', async () => {
  await openPage()
  const first = makeDevice(server)
  await first.signIn()
  const subscription = await buy(first)
  for (let count = 0; count < 4; count += 1) {
    pass(13)
    await makeDevice(server).signIn()
  }
  await refund(server, subscription)
  pass(13)
  await signIn()
  const dialog = within(document.querySelector('dialog')!)
  expect(dialog.getByText('Sign out 3 devices so this one can sync')).toBeTruthy()
  for (let left = 5; left > 2; left -= 1) {
    const buttons = dialog.getAllByRole('button', { name: 'Sign out' })
    expect(buttons).toHaveLength(left)
    await act(async () => void fireEvent.click(buttons[0]!))
    await settled()
  }
  expect(screen.queryByText(/so this one can sync/)).toBeNull()
  expect(screen.getByRole('button', { name: 'Delete account' })).toBeTruthy()
})

it('tells a person whose subscription could not be cancelled that nothing was deleted', async () => {
  await openPage()
  const other = makeDevice(server)
  await other.signIn()
  await buy(other)
  pass(13)
  await signIn()
  await look()
  await press('Delete account')
  const dialog = within(document.querySelector('dialog')!)
  const confirm = () =>
    act(async () => void fireEvent.click(dialog.getByRole('button', { name: 'Delete account' })))
  await act(
    async () => void fireEvent.input(dialog.getByRole('textbox'), { target: { value: EMAIL } }),
  )
  expect(screen.getByText(/^This also cancels your Lander Plus subscription\./)).toBeTruthy()
  vi.spyOn(server.stripe, 'cancelSubscription').mockRejectedValueOnce(new Error(EMAIL))
  await confirm()
  await settled()
  expect(screen.getByRole('alert').textContent).toMatch(/^Your account was not deleted, because/)
  expect(takeErrors()).toEqual(['Not deleted, as Stripe did not cancel'])
  expect(server.accountId()).toBeTruthy()
  await confirm()
  await settled()
  expect(screen.getByText('Your account has been deleted.')).toBeTruthy()
  expect(() => server.accountId()).toThrow()
  expect(await widgets()).toBe(8)
})

it('shows nothing of it on a server from before Lander Plus, and asks for none of it', async () => {
  await seedUnseen()
  await openPage()
  server.isOlder = true
  await offer(true)
  await signIn()
  network.requests.length = 0
  for (let visits = 0; visits < 3; visits += 1) await look()
  await press(/^Background/, 'tab')
  await settled()
  expect(said()).not.toMatch(PLUS)
  expect((await openAddMenu()).canAdd).toBe(false)
  expect(said()).not.toMatch(PLUS)
  // The account, its items and its devices, each time it is looked at.
  const asked = network.requests.filter(({ method }) => method === 'GET').map(({ path }) => path)
  expect(new Set(asked)).toEqual(new Set(['/v1/devices', '/v1/me', '/v1/sync']))
  expect(asked.length).toBeLessThanOrEqual(9)
})
