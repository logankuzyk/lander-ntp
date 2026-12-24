import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'

import { favouritesItem } from '@/backdrop/favourites'
import { type Background, DEFAULT_BACKGROUND } from '@/backdrop/storage'
import { STORY_PHOTOS } from '@/test/fixtures'
import { makeOwnPhotos, OwnPhotosTestProvider } from '@/test/ownPhotos'
import { BillingTestProvider } from '@/test/renderWithBilling'

import { SettingsPanel } from './SettingsPanel'
import meta from './SettingsPanel.stories'

const { settings } = meta.args
const onBackgroundChange = vi.fn()

const draw = (
  background: Partial<Background> = {},
  count = 2,
  mode: 'cycle' | 'pinned' = 'cycle',
) =>
  render(
    <BillingTestProvider>
      <OwnPhotosTestProvider value={{ photos: makeOwnPhotos(count) }}>
        <SettingsPanel
          background={{ ...DEFAULT_BACKGROUND, ...background }}
          currentId={null}
          onBackgroundChange={onBackgroundChange}
          onChange={() => {}}
          onClose={() => {}}
          photos={STORY_PHOTOS}
          settings={{ ...settings, photos: { ...settings.photos, mode } }}
        />
      </OwnPhotosTestProvider>
    </BillingTestProvider>,
  )
const row = (name: string) => screen.queryByText(name, { selector: '.settings__row > span' })
const mine = () => screen.queryByRole('button', { name: 'Mine' })?.getAttribute('aria-pressed')

beforeEach(() => onBackgroundChange.mockClear())

it.each<[string, Partial<Background>, number, 'cycle' | 'pinned', string | null, boolean]>([
  ['no own photo', { photos: 'own' }, 0, 'cycle', null, true],
  ['no choice yet', {}, 2, 'cycle', 'Lander’s photos', true],
  ['one it does not know', { photos: 'friends' }, 2, 'cycle', 'Lander’s photos', true],
  ['own photos', { photos: 'own' }, 2, 'cycle', 'My photos', false],
  ['both', { photos: 'both' }, 2, 'cycle', 'Both', true],
  ['Favourites only', { favouritesOnly: true, photos: 'both' }, 2, 'cycle', null, false],
  ['a photo that is held', { photos: 'both' }, 2, 'pinned', null, false],
])('with %s', (_name, background, count, mode, choice, hasTags) => {
  draw(background, count, mode)
  const label = row('Cycle through')
  expect(label !== null).toBe(choice !== null)
  if (choice) expect(within(label!.parentElement!).getByText(choice)).toBeTruthy()
  expect(row('Tags') !== null).toBe(hasTags)
  // The gallery starts with what is cycled.
  expect(mine()).toBe(count === 0 ? undefined : String(background.photos === 'own'))
})

it('saves the choice and changes nothing else', async () => {
  draw({ colour: '#123456', future: 1, photos: 'both' })
  const field = row('Cycle through')!.parentElement!
  fireEvent.click(within(field).getByRole('combobox'))
  expect(screen.getAllByRole('option').map(({ textContent }) => textContent)).toEqual([
    'Lander’s photos',
    'My photos',
    'Both',
  ])
  await act(async () => void fireEvent.click(screen.getByRole('option', { name: 'My photos' })))
  expect(onBackgroundChange).toHaveBeenCalledExactlyOnceWith({
    ...DEFAULT_BACKGROUND,
    colour: '#123456',
    future: 1,
    photos: 'own',
  })
})

it('counts an own favourite for Favourites only, and says what cycles without one', async () => {
  await favouritesItem.setValue({ ids: ['own-1'], v: 1 })
  const { unmount } = draw()
  const only = () => screen.getByRole<HTMLInputElement>('switch', { name: 'Favourites only' })
  await waitFor(() => expect(only().disabled).toBe(false))
  unmount()
  await favouritesItem.setValue({ ids: ['own-gone'], v: 1 })
  draw({ favouritesOnly: true, photos: 'own' })
  await screen.findByText(
    'None of your favourites can be shown right now, so your own photos are cycled.',
  )
})
