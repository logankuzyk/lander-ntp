import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact'

import meta, { Choice, OwnPhotoMissing, OwnPhotoShown } from './OwnPhotoPage.stories'

const fetch = vi.fn()
const Page = meta.component
const current = () =>
  [...document.querySelectorAll('.background__full')].at(-1)?.getAttribute('src')

const seed = (story: { beforeEach?: unknown }) => (story.beforeEach as () => Promise<void>)()

beforeEach(() => {
  fetch.mockClear()
  vi.stubGlobal('fetch', fetch)
})
afterEach(() => {
  act(cleanup)
  vi.unstubAllGlobals()
})

it('OwnPhotoShown has an own photo, and no credit', async () => {
  await seed(OwnPhotoShown)
  const { container } = render(<Page {...meta.args} />)
  // The page's own pictures have a whole address, and the own photos' has none.
  await waitFor(() => expect(current()).toMatch(/^\/story-photos\//))
  expect(container.querySelector('.credit')).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
})

it('OwnPhotoMissing has one of Lander’s, with its credit', async () => {
  await seed(OwnPhotoMissing)
  const { container } = render(<Page {...meta.args} {...OwnPhotoMissing.args} />)
  await waitFor(() => expect(current()).toMatch(/^http/))
  expect(container.querySelector('.credit')).toBeTruthy()
  expect(fetch).not.toHaveBeenCalled()
})

it('Choice has both, with the tags of Lander’s', async () => {
  await seed(Choice)
  render(<Page {...meta.args} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Settings' }))
  expect(await screen.findByText('Cycle through')).toBeTruthy()
  expect(screen.getByText('Both')).toBeTruthy()
  expect(await screen.findByText('Tags')).toBeTruthy()
  expect(fetch).not.toHaveBeenCalled()
})
