import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { NO_ENTITLEMENT } from '@/billing/shared/entitlement'
import { fakeAccountServer, type ServerRequest } from '@/test/accountServer'
import { fakeCaches } from '@/test/fakeCaches'
import { PAGE_SEEDS, seedPage } from '@/test/seed'
import { UNDO_MS } from '@/widgetSystem/useRemoval'

import { App } from './App'

const email = 'person@example.com'
const paid = { ...NO_ENTITLEMENT, plan: 'monthly' as const, state: 'active' as const }
let server: ReturnType<typeof fakeAccountServer>

beforeEach(async () => {
  server = fakeAccountServer()
  server.setBilling({ entitlement: paid, preview: false })
  for (const id of ['one', 'two', 'three']) server.addPhoto(id)
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (new URL(input).pathname.startsWith('/v1/')) return server.fetch(input, init)
    throw new TypeError('No network')
  })
  vi.stubGlobal('caches', fakeCaches())
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:', revokeObjectURL() {} }))
  await seedPage(PAGE_SEEDS.accountsNews)
  await fakeBrowser.storage.local.set({
    account: { email, token: 'token' },
    entitlement: { email, entitlement: paid, preview: false },
    'sync-choice': { email, state: 'complete', v: 1 },
  })
})
afterEach(() => {
  // Before `fetch` is the real one again.
  act(cleanup)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const isPhotos = ({ path }: ServerRequest) => path.startsWith('/v1/photos')
const deletes = () => server.of('DELETE', '/v1/photos/').map(({ path }) => path.split('/').at(-1))
const settings = () => screen.getByRole('button', { name: 'Settings' })
const openSettings = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Settings' }))
  await screen.findByRole('button', { name: 'Delete your photo 1 of 3' })
}
const press = async (target: HTMLElement) => {
  target.focus()
  await act(async () => {
    fireEvent.click(target)
  })
}
const deletePhoto = async (at: number, of = 3) => {
  await press(screen.getByRole('button', { name: `Delete your photo ${at} of ${of}` }))
  await screen.findByText('Photo deleted.')
}
const undo = () => screen.getByRole('button', { name: 'Undo' })

it('asks for no photos until the settings show them', async () => {
  render(<App />)
  await screen.findByRole('button', { name: 'Settings' })
  await waitFor(() => expect(server.of('GET', '/v1/sync')).not.toEqual([]))
  expect(server.requests.filter(isPhotos)).toEqual([])
  await openSettings()
  expect(server.of('GET', '/v1/photos').length).toBeGreaterThan(0)
})

it('offers Undo in the page’s notice, and puts focus on the photo that is back', async () => {
  render(<App />)
  await openSettings()
  await deletePhoto(2)
  expect(undo().closest('.notice')).toBeTruthy()
  expect((document.activeElement as HTMLElement).dataset.ownPhoto).toBe('three')
  await press(undo())
  const back = await screen.findByRole('button', { name: 'Delete your photo 2 of 3' })
  await waitFor(() => expect(document.activeElement).toBe(back))
  expect(back.dataset.ownPhoto).toBe('two')
  expect(screen.queryByText('Photo deleted.')).toBeNull()
  expect(deletes()).toEqual([])
})

it('deletes the photo once the Undo has passed, and with it dismissed', async () => {
  render(<App />)
  await openSettings()
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  await deletePhoto(2)
  await act(async () => void (await vi.advanceTimersByTimeAsync(UNDO_MS - 100)))
  expect(deletes()).toEqual([])
  await act(async () => void (await vi.advanceTimersByTimeAsync(200)))
  expect(deletes()).toEqual(['two'])
  expect(screen.queryByText('Photo deleted.')).toBeNull()

  await deletePhoto(1, 2)
  const notice = undo().closest<HTMLElement>('.notice')!
  await press(within(notice).getByRole('button', { name: 'Dismiss' }))
  await act(async () => void (await vi.advanceTimersByTimeAsync(10)))
  expect(deletes()).toEqual(['two', 'one'])
  expect((document.activeElement as HTMLElement).dataset.ownPhoto).toBe('three')
})

it('has one Undo: a removed Widget’s takes the place of a photo’s, and the other way round', async () => {
  render(<App />)
  await openSettings()
  await deletePhoto(2)
  fireEvent.click(settings())
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
  await press(screen.getAllByRole('button', { name: /^Remove / })[0]!)
  await waitFor(() => expect(deletes()).toEqual(['two']))
  await waitFor(() => expect(screen.queryByText('Photo deleted.')).toBeNull())
  expect(screen.getByText(/ removed\.$/)).toBeTruthy()

  fireEvent.click(settings())
  await deletePhoto(1, 2)
  await waitFor(() => expect(screen.queryByText(/ removed\.$/)).toBeNull())
  await press(undo())
  await screen.findByRole('button', { name: 'Delete your photo 2 of 2' })
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
})

it('gives focus to the Settings button when the Undo goes after the settings have closed', async () => {
  render(<App />)
  await openSettings()
  await deletePhoto(2)
  fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))
  await press(undo())
  await waitFor(() => expect(screen.queryByText('Photo deleted.')).toBeNull())
  await waitFor(() => expect(document.activeElement).toBe(settings()))
})

it('goes on with uploads after the settings have closed', async () => {
  let answer: (() => void) | undefined
  server.answer = ({ method, path }) =>
    method === 'PUT' && path === '/v1/photos' && server.of('PUT', '/v1/photos').length === 1
      ? new Promise((resolve) => (answer = () => resolve(undefined)))
      : undefined
  const { container } = render(<App />)
  await openSettings()
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
  Object.defineProperty(input, 'files', {
    value: ['four.jpg', 'five.jpg'].map((name) => new File(['a'], name)),
  })
  fireEvent.change(input)
  await screen.findByText('Adding four.jpg (1 of 2)…')
  fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))
  await waitFor(() => expect(answer).toBeDefined())
  answer!()
  await waitFor(() => expect(server.photos).toHaveLength(5))
})

it('takes the photos away at a sign-out in another tab', async () => {
  render(<App />)
  await openSettings()
  await act(() => fakeBrowser.storage.local.remove('account'))
  await waitFor(() => expect(screen.queryByText('Your photos')).toBeNull())
  await waitFor(async () => expect(await fakeBrowser.storage.local.get('ownPhotos')).toEqual({}))
})
