import { fakeBrowser } from 'wxt/testing/fake-browser'

import { AccountClient } from '@/account/account'
import { NO_ENTITLEMENT } from '@/billing/shared/entitlement'
import { PAID, PHOTO_MAX_BYTES } from '@/billing/shared/plans'
import { fakeAccountServer, PHOTO_REFUSALS, type ServerRequest } from '@/test/accountServer'
import { fakeCaches } from '@/test/fakeCaches'

import { OwnPhotosClient } from './client'

const EMAIL = 'person@example.com'
const OTHER = 'other@example.com'
const THUMBNAILS = 'own-photo-thumbnails'
const paid = { ...NO_ENTITLEMENT, plan: 'monthly' as const, state: 'active' as const }

let server: ReturnType<typeof fakeAccountServer>
let caches: ReturnType<typeof fakeCaches>
let account: AccountClient
let own: OwnPhotosClient
let stops: (() => void)[]

const flush = () => vi.advanceTimersByTimeAsync(1)
const signIn = (email = EMAIL) =>
  fakeBrowser.storage.local.set({ account: { email, token: email } })
const kept = async () => (await fakeBrowser.storage.local.get('ownPhotos')).ownPhotos
const ids = (client = own) => client.state.photos?.map(({ id }) => id)
const picture = (name: string, bytes = 3) => {
  const file = new File(['abc'], name)
  if (bytes !== 3) Object.defineProperty(file, 'size', { value: bytes })
  return file
}
const isUpload = ({ method, path }: ServerRequest) => method === 'PUT' && path === '/v1/photos'
const uploads = () => server.requests.filter(isUpload).map(({ body }) => (body as File).name)
const lists = () =>
  server.requests.filter(({ path }) => path === '/v1/photos').length - uploads().length
const deletes = () => server.of('DELETE', '/v1/photos/').map(({ path }) => path.split('/').at(-1))
/** Answers that a test gives when it wants to. */
const hold = (which: (request: ServerRequest) => boolean) => {
  const answers: ((response?: Response) => void)[] = []
  server.answer = (request) =>
    which(request) ? new Promise((resolve) => answers.push(resolve)) : undefined
  return answers
}
const openTab = () => {
  const client = new OwnPhotosClient({ account: new AccountClient({ fetch: server.fetch }) })
  stops.push(client.start())
  return client
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubEnv('BROWSER', 'chrome')
  caches = fakeCaches()
  vi.stubGlobal('caches', caches)
  server = fakeAccountServer()
  server.setBilling({ entitlement: paid, preview: false })
  account = new AccountClient({ fetch: server.fetch })
  own = new OwnPhotosClient({ account })
  await signIn()
  stops = [own.start()]
  await flush()
})
afterEach(async () => {
  stops.forEach((stop) => stop())
  await flush()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the list', () => {
  it('asks for nothing until something shows it, then keeps it with whose it is and its tag', async () => {
    const photo = server.addPhoto()
    expect(server.requests).toEqual([])
    own.watch()
    await flush()
    expect(own.state.photos).toEqual([photo])
    expect(await kept()).toMatchObject({ email: EMAIL, etag: expect.any(String), photos: [photo] })
    expect(await fakeBrowser.storage.sync.get(null)).toEqual({})

    // Another tab has it at once, and only asks whether it has changed.
    const tab = openTab()
    await flush()
    expect(ids(tab)).toEqual([photo.id])
    expect(lists()).toBe(1)
    tab.watch()
    await flush()
    const { etag } = (await kept()) as { etag: string }
    expect(server.requests.at(-1)?.headers.get('if-none-match')).toBe(etag)
    expect(ids(tab)).toEqual([photo.id])
  })

  it('knows its tag when a proxy has marked it as weak', async () => {
    server.answer = () =>
      Response.json({ limit: 100, photos: [] }, { headers: { etag: 'W/"one"' } })
    await own.refresh()
    await own.refresh()
    expect(server.requests.at(-1)?.headers.get('if-none-match')).toBe('"one"')
  })

  it.each([
    ['no JSON', () => new Response('<html>')],
    ['no list', () => Response.json({ photos: 'none' })],
    ['a photo it cannot read', () => Response.json({ photos: [{ id: 1 }] })],
    ['an error', () => Response.json({ error: 'internal_error' }, { status: 500 })],
    ['too many reads', () => Response.json({ error: 'rate_limited' }, { status: 429 })],
    [
      'no connection',
      () => {
        throw new TypeError('offline')
      },
    ],
  ])('keeps the photos that are there at %s', async (_name, answer) => {
    server.addPhoto('one')
    await own.refresh()
    const before = await kept()
    server.answer = answer
    expect(await own.refresh()).toBe(false)
    expect(ids()).toEqual(['one'])
    expect(await kept()).toEqual(before)
    expect(own.state.unread).toBe(false)
  })

  it('says when there is no list to show, until there is one', async () => {
    server.answer = () => new Response('<html>')
    await own.refresh()
    expect(own.state).toMatchObject({ photos: null, unread: true })
    server.answer = undefined
    await own.refresh()
    expect(own.state).toMatchObject({ photos: [], unread: false })
  })

  it('has no photos on a server that does not know of them', async () => {
    server.hasPhotos = false
    expect(await own.refresh()).toBe(true)
    expect(own.state).toMatchObject({ photos: [], unread: false })
  })

  it('makes no request signed out, without Firefox consent, or while the device waits', async () => {
    const tryAll = async () => {
      own.watch()
      own.add([picture('one.jpg')])
      await own.remove('one')
      await own.endUndo()
      expect(await own.thumbnail('one')).toBeNull()
      await flush()
    }
    vi.stubEnv('BROWSER', 'firefox')
    await tryAll()
    vi.stubEnv('BROWSER', 'chrome')
    await fakeBrowser.storage.local.remove('account')
    await tryAll()
    expect(server.requests).toEqual([])

    await signIn()
    server.pending = true
    await account.refresh()
    const count = server.requests.length
    await tryAll()
    expect(server.requests).toHaveLength(count)
  })

  it('lets a device go that has to wait for a place', async () => {
    server.addPhoto()
    await own.refresh()
    server.pending = true
    await own.refresh()
    expect(account.state.status).toBe('pending-device')
    expect(await kept()).toBeUndefined()
    expect(own.state.photos).toBeNull()
  })

  it('reads it again when an upload ended while it was on its way', async () => {
    own.watch()
    await flush()
    const early = Response.json({ limit: 100, photos: [] }, { headers: { etag: '"early"' } })
    const answers = hold(({ method }) => method === 'GET')
    void own.refresh()
    await flush()
    // Another tab adds one meanwhile.
    server.addPhoto('one')
    const stored = (await kept()) as { photos: object[]; rev: number }
    await fakeBrowser.storage.local.set({
      ownPhotos: { ...stored, etag: null, photos: [...server.photos], rev: stored.rev + 1 },
    })
    server.answer = undefined
    answers[0]!(early)
    await flush()
    expect(ids()).toEqual(['one'])
  })
})

describe('whose they are', () => {
  it.each(['signOut', 'deleteAccount', 'revoked', 'pending'] as const)(
    'clears the list and every thumbnail on %s, with no page of photos open',
    async (action) => {
      server.addPhoto('one')
      await own.refresh()
      await own.thumbnail('one')
      expect(caches.ids(THUMBNAILS)).toEqual(['one'])
      stops.splice(0).forEach((stop) => stop())
      if (action === 'revoked') {
        server.answer = () => Response.json({ error: 'signed_out' }, { status: 401 })
        await account.refresh()
      } else if (action === 'pending') {
        server.pending = true
        await account.refresh()
      } else await account[action]()
      expect(await kept()).toBeUndefined()
      expect(await caches.has(THUMBNAILS)).toBe(false)
      if (action !== 'deleteAccount') expect(server.photos).toHaveLength(1)
    },
  )

  it('never shows another account’s, nor what it cannot read', async () => {
    server.addPhoto('one')
    await own.refresh()
    await signIn(OTHER)
    await flush()
    expect(own.state.photos).toBeNull()
    await fakeBrowser.storage.local.set({ ownPhotos: { email: OTHER, photos: 'none' } })
    await flush()
    expect(own.state.photos).toBeNull()
  })

  it('gets the new account’s while something shows them', async () => {
    own.watch()
    await flush()
    server.addPhoto('theirs')
    await signIn(OTHER)
    await flush()
    expect(ids()).toEqual(['theirs'])
    expect(await kept()).toMatchObject({ email: OTHER })
  })

  it.each(['sign-out', 'another account'])('drops a list that comes after %s', async (change) => {
    const answers = hold(({ path }) => path === '/v1/photos')
    const read = own.refresh()
    await flush()
    if (change === 'sign-out') await fakeBrowser.storage.local.remove('account')
    else await signIn(OTHER)
    await flush()
    answers[0]!(Response.json({ limit: 100, photos: [server.addPhoto()] }))
    expect(await read).toBe(false)
    await flush()
    expect(await kept()).toBeUndefined()
    expect(own.state).toMatchObject({ photos: null, unread: false })
  })

  it.each(['sign-out', 'another account'])(
    'ends the uploads at %s, and says nothing of them after',
    async (change) => {
      await own.refresh()
      const answers = hold(isUpload)
      own.add([picture('one.jpg'), picture('two.jpg')])
      await flush()
      expect(own.state.uploading?.name).toBe('one.jpg')
      if (change === 'sign-out') await account.signOut()
      else await signIn(OTHER)
      await flush()
      answers[0]!(Response.json(server.addPhoto(), { status: 201 }))
      await vi.advanceTimersByTimeAsync(60_000)
      expect(uploads()).toEqual(['one.jpg'])
      if (change === 'sign-out') expect(await kept()).toBeUndefined()
      else expect(await kept()).toMatchObject({ email: EMAIL, photos: [] })
      expect(own.state).toMatchObject({ added: 0, failed: [], photos: null, uploading: null })
    },
  )

  it('leaves the list of the next account alone when one of the last comes late', async () => {
    const answers = hold(({ path }) => path === '/v1/photos')
    const read = own.refresh()
    await flush()
    await signIn(OTHER)
    await fakeBrowser.storage.local.set({
      ownPhotos: { email: OTHER, etag: null, photos: [], removing: [], rev: 0 },
    })
    answers[0]!(Response.json({ limit: 100, photos: [server.addPhoto()] }))
    await read
    expect(await kept()).toMatchObject({ email: OTHER, photos: [] })
  })

  it('says nothing to the next account of what failed, was deleted or was on its way', async () => {
    server.addPhoto('one')
    await own.refresh()
    server.photosRefusedWith = 'heic'
    own.add([picture('one.heic')])
    await flush()
    await own.remove('one')
    const answers = hold(isUpload)
    own.add([picture('two.jpg')])
    await flush()
    expect(answers).toHaveLength(1)
    expect(own.state).toMatchObject({ deleted: { id: 'one' }, failed: [{ reason: 'heic' }] })
    await signIn(OTHER)
    await flush()
    expect(own.state).toMatchObject({ deleted: null, failed: [], uploading: null })
  })

  it('keeps no thumbnail that comes after a sign-out', async () => {
    const answers = hold(({ path }) => path.endsWith('/thumbnail'))
    const thumbnail = own.thumbnail('one')
    await flush()
    await account.signOut()
    answers[0]!(new Response('x', { headers: { 'content-type': 'image/webp' } }))
    expect(await thumbnail).toBeNull()
    expect(await caches.has(THUMBNAILS)).toBe(false)
  })
})

describe('thumbnails', () => {
  it('come from the server once, and then from this browser, offline too', async () => {
    server.addPhoto('one')
    expect((await own.thumbnail('one'))?.size).toBe(100)
    server.answer = () => {
      throw new TypeError('offline')
    }
    expect((await own.thumbnail('one'))?.size).toBe(100)
    expect(await own.thumbnail('two')).toBeNull()
    expect(server.of('GET', '/v1/photos/one/thumbnail')).toHaveLength(1)
  })

  it('go with their photo, when it is deleted here or elsewhere', async () => {
    for (const id of ['one', 'two', 'three']) {
      server.addPhoto(id)
      await own.thumbnail(id)
    }
    await own.refresh()
    await own.remove('one')
    expect(caches.ids(THUMBNAILS)).toContain('one')
    await own.endUndo()
    expect(caches.ids(THUMBNAILS)).toEqual(['two', 'three'])
    server.photos.shift()
    server.addPhoto('four')
    await own.refresh()
    expect(caches.ids(THUMBNAILS)).toEqual(['three'])
  })

  it('are no answer that is not a picture', async () => {
    server.answer = () => new Response('<html>', { headers: { 'content-type': 'text/html' } })
    expect(await own.thumbnail('one')).toBeNull()
    expect(await caches.has(THUMBNAILS)).toBe(false)
  })

  it('still show in a browser with no Cache Storage, or one that refuses it', async () => {
    server.addPhoto('one')
    vi.stubGlobal('caches', undefined)
    expect(await own.thumbnail('one')).not.toBeNull()
    const refuse = () => Promise.reject(new DOMException('No', 'SecurityError'))
    vi.stubGlobal('caches', { delete: refuse, has: refuse, open: refuse })
    expect(await own.thumbnail('one')).not.toBeNull()
    await account.signOut()
    expect(await kept()).toBeUndefined()
  })
})

describe('uploads', () => {
  it('go one after another, whatever was picked at once or meanwhile', async () => {
    await own.refresh()
    const answers = hold(isUpload)
    own.add([picture('one.jpg'), picture('two.jpg')])
    await flush()
    expect(uploads()).toEqual(['one.jpg'])
    expect(own.state.uploading).toEqual({ name: 'one.jpg', number: 1, total: 2 })
    own.add([picture('three.jpg')])
    expect(own.state.uploading).toEqual({ name: 'one.jpg', number: 1, total: 3 })
    for (const [at, name] of ['one.jpg', 'two.jpg', 'three.jpg'].entries()) {
      expect(own.state.uploading?.name).toBe(name)
      expect(answers).toHaveLength(at + 1)
      answers[at]!()
      await flush()
    }
    expect(uploads()).toEqual(['one.jpg', 'two.jpg', 'three.jpg'])
    expect(own.state).toMatchObject({ added: 3, failed: [], uploading: null })
    expect(own.state.photos).toHaveLength(3)
  })

  it('sends the picture itself, and not as JSON', async () => {
    own.add([picture('one.jpg')])
    await flush()
    const request = server.requests.find(isUpload)!
    expect(await (request.body as Blob).text()).toBe('abc')
    expect(request.headers.get('content-type')).toBe('application/octet-stream')
  })

  it('takes turns with another tab’s, and both have all the photos', async () => {
    const tab = openTab()
    const answers = hold(isUpload)
    own.add([picture('one.jpg')])
    tab.add([picture('two.jpg')])
    await flush()
    expect(uploads()).toHaveLength(1)
    answers[0]!()
    await flush()
    expect(uploads()).toHaveLength(2)
    answers[1]!()
    await flush()
    expect(server.photos).toHaveLength(2)
    for (const one of [own, tab]) expect(ids(one)).toEqual(server.photos.map(({ id }) => id))
  })

  it.each(Object.entries(PHOTO_REFUSALS).filter(([error]) => error !== 'busy'))(
    'names a refusal with %s, and goes on with the next',
    async (error, status) => {
      server.addPhoto('there')
      await own.refresh()
      server.answer = (request) =>
        isUpload(request) && (request.body as File).name === 'one.jpg'
          ? Response.json({ error }, { status })
          : undefined
      own.add([picture('one.jpg'), picture('two.jpg')])
      await flush()
      const reason =
        error === 'photos_unavailable'
          ? 'unavailable'
          : error === 'rate_limited'
            ? 'too-many-tries'
            : error.replaceAll('_', '-')
      expect(own.state.failed).toEqual([{ id: expect.any(Number), name: 'one.jpg', reason }])
      expect(own.state.added).toBe(1)
      expect(own.state.photos).toHaveLength(2)
      own.clearFailed()
      expect(own.state.failed).toEqual([])
    },
  )

  it.each([
    ['a proxy’s refusal', () => new Response('<html>', { status: 413 })],
    ['an error it does not know', () => Response.json({ error: 'toString' }, { status: 422 })],
    ['a fault', () => Response.json({ error: 'internal_error' }, { status: 500 })],
  ])('has one name for %s', async (_name, answer) => {
    server.answer = (request) => (isUpload(request) ? answer() : undefined)
    own.add([picture('one.jpg')])
    await flush()
    expect(own.state.failed).toMatchObject([{ reason: 'unavailable' }])
    expect(uploads()).toHaveLength(1)
  })

  it('sends none over 25 MB, and one of just that', async () => {
    own.add([picture('big.png', PHOTO_MAX_BYTES + 1), picture('fits.png', PHOTO_MAX_BYTES)])
    await flush()
    expect(uploads()).toEqual(['fits.png'])
    expect(own.state.failed).toMatchObject([{ name: 'big.png', reason: 'too-large' }])
  })

  it('sends no more than there is room for', async () => {
    for (let at = 0; at < PAID.photos - 1; at += 1) server.addPhoto(`photo-${at}`)
    own.add([picture('last.jpg'), picture('over.jpg')])
    await flush()
    expect(uploads()).toEqual(['last.jpg'])
    expect(own.state.photos).toHaveLength(PAID.photos)
    expect(own.state.failed).toMatchObject([{ name: 'over.jpg', reason: 'too-many-photos' }])
  })

  it('makes room first when a deleted photo still has its Undo', async () => {
    for (let at = 0; at < PAID.photos; at += 1) server.addPhoto(`photo-${at}`)
    await own.refresh()
    await own.remove('photo-7')
    own.add([picture('new.jpg')])
    await flush()
    expect(own.state).toMatchObject({ deleted: null, failed: [] })
    expect(deletes()).toEqual(['photo-7'])
    expect(server.photos).toHaveLength(PAID.photos)
  })

  it('shows a photo again that could not be deleted to make room, and says so', async () => {
    for (let at = 0; at < PAID.photos; at += 1) server.addPhoto(`photo-${at}`)
    await own.refresh()
    await own.remove('photo-7')
    server.answer = ({ method }) => {
      if (method === 'DELETE') throw new TypeError('offline')
      return undefined
    }
    own.add([picture('new.jpg')])
    await flush()
    expect(own.state).toMatchObject({
      deleted: null,
      deleteFailed: true,
      failed: [{ reason: 'too-many-photos' }],
    })
    expect(ids()).toHaveLength(PAID.photos)
    expect(uploads()).toEqual([])
  })

  it('tries a busy server again after some seconds, a few times', async () => {
    server.photosRefusedWith = 'busy'
    own.add([picture('one.jpg')])
    await flush()
    expect(uploads()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(uploads()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(uploads()).toHaveLength(2)
    expect(own.state).toMatchObject({ failed: [], uploading: { name: 'one.jpg' } })
    server.photosRefusedWith = undefined
    await vi.advanceTimersByTimeAsync(6_000)
    expect(own.state).toMatchObject({ added: 1, failed: [], uploading: null })
  })

  it('gives up on a server that stays busy', async () => {
    server.photosRefusedWith = 'busy'
    own.add([picture('one.jpg')])
    await vi.advanceTimersByTimeAsync(600_000)
    expect(uploads()).toHaveLength(4)
    expect(own.state).toMatchObject({ failed: [{ reason: 'busy' }], uploading: null })
  })

  /** The connection drops during the first upload, which the server may still have taken. */
  const drop = (isTaken: boolean, how: 'throws' | 502 | 504 | 524 = 'throws') => {
    let count = 0
    server.answer = (request) => {
      if (!isUpload(request) || (count += 1) > 1) return undefined
      if (isTaken) server.addPhoto('taken', request.query.get('upload')!)
      if (how !== 'throws') return new Response('<html>', { status: how })
      throw new TypeError('Failed to fetch')
    }
  }

  it.each(['throws', 502, 504, 524] as const)(
    'finds a photo that arrived though its answer did not (%s), and sends it once',
    async (how) => {
      server.addPhoto('before')
      drop(true, how)
      own.add([picture('one.jpg'), picture('two.jpg')])
      await vi.advanceTimersByTimeAsync(3_100)
      expect(uploads()).toEqual(['one.jpg', 'two.jpg'])
      expect(server.photos).toHaveLength(3)
      expect(ids()).toEqual(server.photos.map(({ id }) => id))
      expect(own.state).toMatchObject({ added: 2, failed: [] })
    },
  )

  it('sends a photo again that did not arrive', async () => {
    server.addPhoto('before')
    drop(false)
    own.add([picture('one.jpg')])
    await vi.advanceTimersByTimeAsync(3_100)
    expect(uploads()).toEqual(['one.jpg', 'one.jpg'])
    expect(server.photos).toHaveLength(2)
    expect(own.state).toMatchObject({ added: 1, failed: [] })
  })

  it('does not take another device’s photo for one that never arrived', async () => {
    server.addPhoto('before')
    let isFirst = true
    server.answer = (request) => {
      if (!isUpload(request) || !isFirst) return undefined
      isFirst = false
      server.addPhoto('of-another-device', 'another-upload')
      throw new TypeError('Failed to fetch')
    }
    own.add([picture('one.jpg')])
    await vi.advanceTimersByTimeAsync(3_100)
    expect(uploads()).toEqual(['one.jpg', 'one.jpg'])
    expect(server.photos).toHaveLength(3)
    expect(own.state).toMatchObject({ added: 1, failed: [] })
  })

  it('looks once more after the last try', async () => {
    await own.refresh()
    server.answer = (request) => {
      if (!isUpload(request)) return undefined
      if (uploads().length === 4) server.addPhoto('at-last', request.query.get('upload')!)
      throw new TypeError('Failed to fetch')
    }
    own.add([picture('one.jpg')])
    await vi.advanceTimersByTimeAsync(600_000)
    expect(uploads()).toHaveLength(4)
    expect(own.state).toMatchObject({ added: 1, failed: [] })
  })

  it('does not send it twice when the server was still at the first', async () => {
    await own.refresh()
    let count = 0
    server.answer = (request) => {
      if (!isUpload(request)) return undefined
      count += 1
      if (count === 1) throw new TypeError('Failed to fetch')
      // It ends right after it turned the second away.
      server.addPhoto('slow', request.query.get('upload')!)
      return Response.json({ error: 'busy' }, { status: 503 })
    }
    own.add([picture('one.jpg')])
    await vi.advanceTimersByTimeAsync(600_000)
    expect(uploads()).toHaveLength(2)
    expect(own.state).toMatchObject({ added: 1, failed: [] })
  })

  it('names a lost connection, sends nothing blindly, and goes on', async () => {
    await own.refresh()
    server.answer = () => {
      throw new TypeError('offline')
    }
    own.add([picture('one.jpg'), picture('two.jpg')])
    await vi.advanceTimersByTimeAsync(3_100)
    server.answer = undefined
    await vi.advanceTimersByTimeAsync(3_100)
    // The second had its own try, and one more once there was a list to go by.
    expect(uploads()).toEqual(['one.jpg', 'two.jpg', 'two.jpg'])
    expect(own.state).toMatchObject({
      added: 1,
      failed: [{ name: 'one.jpg', reason: 'network' }],
      uploading: null,
    })
  })

  it('reads the list when an upload’s answer cannot be read', async () => {
    server.answer = (request) => {
      if (!isUpload(request)) return undefined
      server.addPhoto('odd')
      return new Response('<html>', { status: 201 })
    }
    own.add([picture('one.jpg')])
    await flush()
    expect(ids()).toEqual(['odd'])
    expect(own.state).toMatchObject({ added: 1, failed: [] })
  })
})

describe('deleting', () => {
  beforeEach(async () => {
    for (const id of ['one', 'two', 'three']) server.addPhoto(id)
    await own.refresh()
  })

  it('takes the photo away in every tab, and from the server once its Undo has passed', async () => {
    const tab = openTab()
    await own.remove('two')
    await flush()
    expect(ids()).toEqual(['one', 'three'])
    expect(ids(tab)).toEqual(['one', 'three'])
    expect(own.state.deleted?.id).toBe('two')
    expect(tab.state.deleted).toBeNull()
    // Not even a new list brings it back.
    server.addPhoto('four')
    await tab.refresh()
    expect(ids(tab)).toEqual(['one', 'three', 'four'])
    expect(deletes()).toEqual([])
    await own.endUndo()
    await flush()
    expect(deletes()).toEqual(['two'])
    expect(server.photos.map(({ id }) => id)).toEqual(['one', 'three', 'four'])
    expect(await kept()).toMatchObject({
      photos: [{ id: 'one' }, { id: 'three' }, { id: 'four' }],
      removing: [],
    })
  })

  it('puts it back where it was, and the server never hears of it', async () => {
    await own.remove('two')
    await own.undoDelete()
    await own.endUndo()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(ids()).toEqual(['one', 'two', 'three'])
    expect(own.state.deleted).toBeNull()
    expect(deletes()).toEqual([])
  })

  it('ends the Undo of the one before', async () => {
    await own.remove('one')
    const first = own.state.deleted
    await own.remove('two')
    await flush()
    expect(deletes()).toEqual(['one'])
    expect(own.state.deleted?.id).toBe('two')
    expect(own.state.deleted?.identity).not.toBe(first?.identity)
    await own.undoDelete()
    expect(ids()).toEqual(['two', 'three'])
  })

  it('shows it again when the server could not be asked, and says so until the next', async () => {
    server.answer = () => {
      throw new TypeError('offline')
    }
    await own.remove('two')
    await own.endUndo()
    expect(ids()).toEqual(['one', 'two', 'three'])
    expect(own.state.deleteFailed).toBe(true)
    server.answer = undefined
    await own.remove('two')
    expect(own.state.deleteFailed).toBe(false)
  })

  it('is done when another device was first', async () => {
    await own.remove('two')
    server.photos.splice(1, 1)
    await own.endUndo()
    expect(ids()).toEqual(['one', 'three'])
    expect(own.state.deleteFailed).toBe(false)
  })

  it('finishes what a closed tab left, but not while that tab may still offer the Undo', async () => {
    await own.remove('two')
    stops.splice(0).forEach((stop) => stop())
    openTab()
    await flush()
    expect(deletes()).toEqual([])
    await vi.advanceTimersByTimeAsync(149_000)
    openTab()
    await flush()
    expect(deletes()).toEqual([])
    await vi.advanceTimersByTimeAsync(1_000)
    openTab()
    await flush()
    expect(deletes()).toEqual(['two'])
  })

  it('leaves an Undo alone that someone is still at in another tab, however long', async () => {
    await own.remove('two')
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    openTab()
    await flush()
    expect(deletes()).toEqual([])
    expect(own.state.deleted?.id).toBe('two')
    await own.undoDelete()
    expect(ids()).toEqual(['one', 'two', 'three'])
  })

  it('keeps a deletion when an older list comes late to another tab', async () => {
    await fakeBrowser.storage.local.remove('ownPhotos')
    await flush()
    const answers = hold(({ method, path }) => method === 'GET' && path === '/v1/photos')
    const tab = openTab()
    const late = tab.refresh()
    await flush()
    server.answer = undefined
    await own.refresh()
    await own.remove('two')
    answers[0]!(Response.json({ photos: [] }))
    await late
    await flush()
    expect(own.state.deleted?.id).toBe('two')
    expect(ids()).toEqual(['one', 'three'])
  })
})
