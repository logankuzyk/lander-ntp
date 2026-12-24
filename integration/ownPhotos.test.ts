import { beforeEach, expect, it, vi } from 'vitest'

import type { OwnPhotosClient } from '../src/photos/own/client.js'
import { fakeCaches } from '../src/test/fakeCaches.js'
import { type Device, EMAIL, makeDevice, makeServer, puts, quiet, type Server } from './devices.js'

const THUMBNAILS = 'own-photo-thumbnails'
let server: Server
let one: Device
let two: Device
let caches: ReturnType<typeof fakeCaches>

beforeEach(async () => {
  // The clients read the list again when the page comes back to view.
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }))
  // The devices share it, so what each keeps there is told by the photo.
  caches = fakeCaches()
  vi.stubGlobal('caches', caches)
  server = await makeServer({ photos: true })
  one = makeDevice(server)
  two = makeDevice(server)
  await one.signIn()
  await two.signIn()
  server.entitlements.grantComplimentary(server.accountId())
})

const pictures = (...names: string[]) => names.map((name) => new File([name], name))
const ids = ({ state }: OwnPhotosClient) => state.photos?.map(({ id }) => id)
const uploads = (device: Device) =>
  device.requests.filter(({ method, path }) => method === 'PUT' && path === '/v1/photos')
const settled = async (photos: OwnPhotosClient) => {
  await vi.waitFor(() => expect(photos.state.uploading).toBeNull())
  await quiet(server)
}
const add = async (photos: OwnPhotosClient, ...names: string[]) => {
  photos.add(pictures(...names))
  await settled(photos)
}

it('adds photos on one device, lists them on another, and deletes one on both', async () => {
  const convert = vi.spyOn(server.images, 'convert')
  const here = one.openPhotos()
  await quiet(server)
  await add(here, 'one.jpg', 'two.jpg', 'three.jpg')
  expect(convert.mock.calls.map(([bytes]) => Buffer.from(bytes).toString())).toEqual([
    'one.jpg',
    'two.jpg',
    'three.jpg',
  ])
  expect(here.state).toMatchObject({ added: 3, failed: [] })

  const there = two.openPhotos()
  await quiet(server)
  expect(ids(there)).toEqual(ids(here))
  expect(ids(there)).toHaveLength(3)
  const [first, second, third] = ids(here)!
  expect((await there.thumbnail(second!))?.size).toBe(100)

  await here.remove(second!)
  await quiet(server)
  expect(ids(here)).toEqual([first, third])
  // Until its Undo has passed it is still the account's.
  await there.refresh()
  expect(ids(there)).toHaveLength(3)
  await here.endUndo()
  await there.refresh()
  expect(ids(there)).toEqual([first, third])
  expect(server.photoFiles.size).toBe(4)
  expect(caches.ids(THUMBNAILS)).toEqual([])

  // Nothing of them is synced, by the account or the browser.
  for (const device of [one, two]) {
    expect(JSON.stringify(await device.page())).not.toContain('own-')
  }
  // The kept list is up to date, and the server says no more than that.
  const send = vi.spyOn(two.account, 'send')
  await there.refresh()
  expect((await send.mock.results[0]!.value).status).toBe(304)
})

it('finds a photo whose answer was lost, and sends it once', async () => {
  const here = one.openPhotos()
  await quiet(server)
  one.losesAnswer = true
  await add(here, 'one.jpg')
  expect(uploads(one)).toHaveLength(1)
  expect(ids(here)).toHaveLength(1)
  expect(here.state).toMatchObject({ added: 1, failed: [] })
})

it('names what the server says of a picture, and goes on', async () => {
  const here = one.openPhotos()
  await quiet(server)
  const { answer } = server.images
  vi.spyOn(server.images, 'convert').mockResolvedValueOnce('heic').mockResolvedValue(answer)
  await add(here, 'IMG_1.HEIC', 'one.jpg')
  expect(here.state).toMatchObject({
    added: 1,
    failed: [{ name: 'IMG_1.HEIC', reason: 'heic' }],
  })
})

it('keeps the photos after a Lapse: they can be seen and deleted, and none added', async () => {
  const here = one.openPhotos()
  await quiet(server)
  await add(here, 'one.jpg', 'two.jpg')
  server.entitlements.revokeComplimentary(server.accountId())
  await add(here, 'three.jpg')
  expect(here.state.failed).toMatchObject([{ name: 'three.jpg', reason: 'not-paid' }])
  await here.refresh()
  const [first, second] = ids(here)!
  expect((await here.thumbnail(second!))?.size).toBe(100)
  await here.remove(first!)
  await here.endUndo()
  await here.refresh()
  expect(ids(here)).toEqual([second])
  expect(server.photoFiles.size).toBe(2)
})

it('takes every copy from this browser at a sign-out, and none from the account', async () => {
  const here = one.openPhotos()
  await quiet(server)
  await add(here, 'one.jpg')
  const [id] = ids(here)!
  await here.thumbnail(id!)
  expect(caches.ids(THUMBNAILS)).toEqual([id])
  expect(await one.storage.getItem('local:ownPhotos')).toMatchObject({ email: EMAIL })
  await one.account.signOut()
  await quiet(server)
  expect(here.state.photos).toBeNull()
  expect(await one.storage.getItem('local:ownPhotos')).toBeNull()
  expect(await caches.has(THUMBNAILS)).toBe(false)

  // Another person on this browser sees none of them.
  await one.signIn('other@example.com')
  await vi.waitFor(() => expect(here.state.photos).toEqual([]))
  await one.account.signOut()
  await one.signIn()
  await vi.waitFor(() => expect(ids(here)).toEqual([id]))
})

it('has the first upload cycle own photos on both devices, and keeps a later choice', async () => {
  const photosOf = async (device: Device) =>
    ((await device.page()).background as { photos?: string } | undefined)?.photos
  const here = one.openPhotos()
  await quiet(server)
  await add(here, 'one.jpg')
  expect(await photosOf(one)).toBe('both')
  await vi.waitFor(async () => expect(puts(one)).toContain('/v1/sync/background'))
  await quiet(server)
  await two.view()
  expect(await photosOf(two)).toBe('both')

  await two.edit({ background: { ...((await two.page()).background as object), photos: 'own' } })
  await quiet(server)
  await one.view()
  expect(await photosOf(one)).toBe('own')
  await add(here, 'two.jpg')
  expect(await photosOf(one)).toBe('own')
})

it('shows a whole photo and its point to keep in view on both, after a Lapse too', async () => {
  const here = one.openPhotos()
  const there = two.openPhotos()
  await quiet(server)
  await add(here, 'one.jpg')
  await there.refresh()
  const [id] = ids(here)!
  expect(id).toMatch(/^own-/)
  server.entitlements.revokeComplimentary(server.accountId())

  expect(await there.bringPhoto(id!)).toBe('here')
  expect((await there.photo(id!))?.size).toBe(900)
  expect(await there.bringPhoto('own-none')).toBe('gone')

  expect(await there.setFocus(id!, { x: 12.5, y: 80 })).toBe(true)
  await here.refresh()
  expect(here.state.photos?.[0]?.focus).toEqual({ x: 12.5, y: 80 })
  expect(await there.setFocus(id!, { x: 101, y: 0 })).toBe(false)
  expect(there.state.photos?.[0]?.focus).toEqual({ x: 12.5, y: 80 })

  server.isUp = false
  expect(await there.setFocus(id!, { x: 1, y: 1 })).toBe(false)
  expect((await there.photo(id!))?.size).toBe(900)
  expect(there.state.photos?.[0]?.focus).toEqual({ x: 12.5, y: 80 })
  server.isUp = true

  await one.account.signOut()
  expect(await here.photo(id!)).toBeNull()
  expect(await caches.has('own-photos')).toBe(false)
})
