import { fakeBrowser } from 'wxt/testing/fake-browser'

import { includeOwnPhotos, photoChoice } from './photoChoice'
import { backgroundItem, checkBackground, DEFAULT_BACKGROUND } from './storage'

const stored = async () => (await fakeBrowser.storage.sync.get('background')).background

it('reads the choice, and counts one it does not know as none', () => {
  expect(photoChoice(DEFAULT_BACKGROUND)).toBe('lander')
  for (const photos of ['lander', 'own', 'both']) {
    expect(photoChoice(checkBackground({ kind: 'photo', photos }))).toBe(photos)
  }
  for (const photos of ['friends', 7, null, { kind: 'own' }]) {
    expect(photoChoice(checkBackground({ kind: 'photo', photos }))).toBe('lander')
  }
})

it.each(['friends', 7, null, { kind: 'own' }])('writes %j back unchanged', async (photos) => {
  await fakeBrowser.storage.sync.set({ background: { kind: 'photo', photos } })
  const { newer, value } = await backgroundItem.read()
  expect(newer).toBe(false)
  await backgroundItem.setValue({ ...value, favouritesOnly: true })
  expect(await stored()).toMatchObject({ favouritesOnly: true, photos })
})

it('stores nothing about it until there is a choice', async () => {
  await backgroundItem.setValue({ ...(await backgroundItem.getValue()), favouritesOnly: true })
  expect(await stored()).not.toHaveProperty('photos')
})

it.each([
  [undefined, 'both'],
  ['lander', 'both'],
  ['own', 'own'],
  ['both', 'both'],
  ['friends', 'friends'],
])('with the first own photo %s becomes %s', async (photos, after) => {
  await fakeBrowser.storage.sync.set({
    background: { colour: '#123456', future: 1, kind: 'colour', ...(photos && { photos }), v: 1 },
  })
  await includeOwnPhotos(backgroundItem)
  expect(await stored()).toMatchObject({
    colour: '#123456',
    future: 1,
    kind: 'colour',
    photos: after,
  })
})

it('leaves a newer version’s background alone', async () => {
  const background = { kind: 'photo', v: 2 }
  await fakeBrowser.storage.sync.set({ background })
  await includeOwnPhotos(backgroundItem)
  expect(await stored()).toEqual(background)
})
