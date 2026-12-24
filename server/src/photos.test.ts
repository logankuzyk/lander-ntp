import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { endAccount } from './accountDeletion.js'
import { deleteInactiveAccounts } from './accounts.js'
import { restoreDump } from './backups.js'
import { openDatabase } from './database.js'
import { Entitlements } from './entitlements.js'
import { FakeImageProcessor, type ImageRefusal } from './images.js'
import type { ObjectStore } from './objectStore.js'
import { type OwnPhoto, Photos } from './photos.js'

const picture = new Uint8Array(3)
/** What the fake makes of a picture, in both files. */
const photoBytes = 1000
const databases: DatabaseSync[] = []
let logged: string[]

/** Objects in memory. `fail` is asked before each call, and may throw or wait. */
function makeStore() {
  const objects = new Map<string, { contentType?: string; value: Uint8Array }>()
  const fail =
    vi.fn<(call: 'delete' | 'get' | 'list' | 'put', key: string) => Promise<void> | void>()
  const store: ObjectStore = {
    delete: async (key) => {
      await fail('delete', key)
      objects.delete(key)
    },
    get: async (key) => {
      await fail('get', key)
      return objects.get(key)?.value
    },
    list: async () => {
      await fail('list', 'before')
      const listed = [...objects.keys()].map((key) => ({ key }))
      await fail('list', 'after')
      return listed
    },
    put: async (key, value, _signal, contentType) => {
      await fail('put', key)
      objects.set(key, { contentType, value })
    },
  }
  return { fail, keys: () => [...objects.keys()].sort(), objects, store }
}

function makeServer({ isOn = true, totalBytes = 1_000_000 } = {}) {
  const db = new DatabaseSync(':memory:')
  databases.push(db)
  db.exec(`
    CREATE TABLE user (id TEXT PRIMARY KEY, email TEXT NOT NULL, createdAt TEXT);
    CREATE TABLE session (id TEXT PRIMARY KEY, userId TEXT, updatedAt TEXT);
    CREATE TABLE verification (id TEXT PRIMARY KEY, identifier TEXT);
    CREATE TABLE settings_account (user_id TEXT PRIMARY KEY, last_used_at INTEGER);
    CREATE TABLE deleted_account (user_id TEXT PRIMARY KEY, deleted_at TEXT NOT NULL);
  `)
  const time = { now: new Date('2027-01-01T00:00:00.000Z') }
  const clock = { now: () => time.now }
  const entitlements = new Entitlements(db, clock)
  const images = new FakeImageProcessor()
  const memory = makeStore()
  const photos = new Photos({
    clock,
    db,
    entitlements,
    removeWithinMs: 50,
    ...(isOn ? { images, store: memory.store } : {}),
    totalBytes,
  })
  for (const id of ['u1', 'u2']) {
    db.prepare('INSERT INTO user VALUES (?, ?, ?)').run(id, `${id}@example.com`, '2027-01-01')
    entitlements.grantComplimentary(id)
  }
  const add = async (accountId = 'u1'): Promise<OwnPhoto> => {
    const result = await photos.add(accountId, picture)
    if (typeof result === 'string') throw new Error(`Refused as ${result}`)
    return result
  }
  /** Rows made by hand, for the limits. */
  const fill = (count: number, accountId = 'u1', bytes = 1) => {
    const insert = db.prepare(
      `INSERT INTO own_photo (id, user_id, bytes, width, height, created_at)
       VALUES (?, ?, ?, 1, 1, '2026-01-01')`,
    )
    for (let index = 0; index < count; index += 1)
      insert.run(`own-${accountId}-${index}`, accountId, bytes)
  }
  const count = (table: string) =>
    (db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }).count
  /** No row without both of its files. */
  const expectWhole = () => {
    const rows = db.prepare('SELECT id FROM own_photo').all() as { id: string }[]
    for (const { id } of rows) {
      expect(memory.keys()).toEqual(expect.arrayContaining([`${id}.webp`, `${id}.thumbnail.webp`]))
    }
  }
  return { ...memory, add, clock, count, db, entitlements, expectWhole, fill, images, photos, time }
}

/** Holds the fake's answer back until it is let go. */
function hold(images: FakeImageProcessor) {
  let open = () => undefined as void
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  vi.spyOn(images, 'convert').mockImplementation(async () => {
    await opened
    return images.answer
  })
  return open
}

beforeEach(() => {
  logged = []
  for (const method of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...words) => {
      logged.push(words.map(String).join(' '))
    })
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const db of databases.splice(0)) if (db.isOpen) db.close()
})

describe('adding a photo', () => {
  it('keeps both files and what it is, and lists the oldest first', async () => {
    const { add, objects, photos, time } = makeServer()
    const first = await add()
    expect(first).toEqual({
      bytes: photoBytes,
      created: '2027-01-01T00:00:00.000Z',
      focus: { x: 50, y: 50 },
      height: 1600,
      id: expect.stringMatching(/^own-[0-9a-f-]{36}$/),
      width: 2560,
    })
    expect(
      [...objects].map(([key, { contentType, value }]) => [key, contentType, value.length]),
    ).toEqual([
      [`${first.id}.webp`, 'image/webp', 900],
      [`${first.id}.thumbnail.webp`, 'image/webp', 100],
    ])
    time.now = new Date('2027-01-02')
    const second = await add()
    expect(second.id).not.toBe(first.id)
    expect(photos.list('u1')).toEqual([first, second])
  })

  it.each<ImageRefusal>([
    'broken',
    'busy',
    'heic',
    'too_heavy',
    'too_large',
    'too_many_pixels',
    'unsupported_format',
  ])('passes on that a picture is refused as %s, and keeps nothing', async (refusal) => {
    const { count, images, keys, photos } = makeServer()
    images.answer = refusal
    expect(await photos.add('u1', picture)).toBe(refusal)
    expect(count('own_photo') + count('own_photo_file') + keys().length).toBe(0)
  })

  it('is only for an account that pays, and one whose payment failed', async () => {
    const { add, entitlements, images, photos } = makeServer()
    const convert = vi.spyOn(images, 'convert')
    entitlements.revokeComplimentary('u1')
    expect(await photos.add('u1', picture)).toBe('not_paid')
    expect(await photos.add('nobody', picture)).toBe('not_paid')
    // Refused before the work of converting it.
    expect(convert).not.toHaveBeenCalled()
    entitlements.record({
      accountId: 'u1',
      cancelsAt: null,
      customerId: 'cus_1',
      endedAt: null,
      periodEnd: null,
      plan: 'monthly',
      refundedAt: null,
      status: 'past_due',
      subscriptionId: 'sub_1',
    })
    await add()
  })

  it('stops at 100 for each account', async () => {
    const { add, fill, images, photos } = makeServer()
    const convert = vi.spyOn(images, 'convert')
    fill(99)
    await add()
    convert.mockClear()
    expect(await photos.add('u1', picture)).toBe('too_many_photos')
    expect(convert).not.toHaveBeenCalled()
    await add('u2')
    await photos.remove('u1', 'own-u1-0')
    await add()
  })

  it('does not pass 100 with two at once, and leaves nothing of the one refused', async () => {
    const { fill, images, keys, photos } = makeServer()
    fill(99)
    const open = hold(images)
    const both = [photos.add('u1', picture), photos.add('u1', picture)]
    open()
    const results = await Promise.all(both)
    expect(results.filter((result) => result === 'too_many_photos')).toHaveLength(1)
    expect(photos.list('u1')).toHaveLength(100)
    expect(keys()).toHaveLength(2)
    const kept = results.find((result) => typeof result === 'object')
    expect(keys()).toContain(`${kept?.id}.webp`)
  })

  it('stops at the total of all accounts, and takes one that just fits', async () => {
    const { add, fill, images, photos } = makeServer({ totalBytes: 5 * photoBytes })
    const convert = vi.spyOn(images, 'convert')
    fill(4, 'u2', photoBytes)
    await add()
    convert.mockClear()
    expect(await photos.add('u1', picture)).toBe('storage_full')
    expect(convert).not.toHaveBeenCalled()
    // Room, but not enough of it.
    await photos.remove('u2', 'own-u2-0')
    fill(1, 'u1', 1)
    expect(await photos.add('u1', picture)).toBe('storage_full')
  })

  it('does not pass the total with two at once, not even for a moment', async () => {
    const { fill, images, objects, photos } = makeServer({ totalBytes: 5 * photoBytes })
    fill(4, 'u2', photoBytes)
    const open = hold(images)
    const both = [photos.add('u1', picture), photos.add('u2', picture)]
    open()
    expect((await Promise.all(both)).filter((result) => result === 'storage_full')).toHaveLength(1)
    expect(objects.size).toBe(2)
  })
})

describe('what comes in the middle of an upload', () => {
  it.each<[string, (server: ReturnType<typeof makeServer>) => unknown, string]>([
    ['the account is deleted', ({ db }) => db.exec("DELETE FROM user WHERE id = 'u1'"), 'not_paid'],
    ['its plan ends', ({ entitlements }) => entitlements.revokeComplimentary('u1'), 'not_paid'],
    ['it is blocked', ({ photos }) => photos.block('u1'), 'blocked'],
  ])('is seen before the photo is kept, when %s', async (_name, happen, refusal) => {
    const server = makeServer()
    const { count, fail, keys, photos } = server
    // As the last of the files is put.
    fail.mockImplementation((call, key) => {
      if (call === 'put' && key.includes('thumbnail')) happen(server)
    })
    expect(await photos.add('u1', picture)).toBe(refusal)
    expect(count('own_photo') + count('own_photo_file')).toBe(0)
    expect(keys()).toEqual([])
  })

  it('is kept from by a sweep, which leaves the files of an upload alone', async () => {
    const { add, expectWhole, fail, photos } = makeServer()
    fail.mockImplementation(async (call, key) => {
      if (call === 'put' && key.includes('thumbnail')) await photos.removeFiles()
    })
    await add()
    expectWhole()
  })

  it('is not kept once its files may have been taken for left behind', async () => {
    const { count, fail, keys, photos, time } = makeServer()
    fail.mockImplementation((call) => {
      if (call === 'put') time.now = new Date('2027-01-01T01:00:00.000Z')
    })
    expect(await photos.add('u1', picture)).toBe('photos_unavailable')
    expect(count('own_photo')).toBe(0)
    await photos.removeFiles()
    expect(keys()).toEqual([])
  })
})

describe('a store that fails', () => {
  it.each(['.webp', '.thumbnail.webp'])(
    'while %s is put, leaves no row, and a later sweep takes what is there',
    async (suffix) => {
      const { count, fail, keys, photos, time } = makeServer()
      fail.mockImplementation((call, key) => {
        if (call === 'put' && /^own-[0-9a-f-]+(.*)$/.exec(key)?.[1] === suffix) {
          throw new Error('down, with a secret in it')
        }
      })
      expect(await photos.add('u1', picture)).toBe('photos_unavailable')
      expect(photos.list('u1')).toEqual([])
      expect(logged.join()).toContain('"level":"error"')
      expect(logged.join()).not.toMatch(/secret|u1/)
      expect(keys()).toHaveLength(1)
      // Not yet: the put that failed may still arrive there.
      await photos.removeFiles()
      expect(keys()).toHaveLength(1)
      time.now = new Date('2027-01-01T01:00:00.000Z')
      expect(await photos.removeFiles()).toBe(0)
      expect(keys()).toEqual([])
      expect(count('own_photo_file')).toBe(0)
    },
  )

  it('at a removal, has the photo gone at once and its files later', async () => {
    const { add, expectWhole, fail, keys, photos } = makeServer({ totalBytes: photoBytes })
    const { id } = await add()
    fail.mockImplementation((call, key) => {
      if (call === 'delete' && key.includes('thumbnail')) throw new Error('down')
    })
    expect(await photos.remove('u1', id)).toBe(true)
    expect(photos.list('u1')).toEqual([])
    expect(await photos.open('u1', id, 'photo')).toBeUndefined()
    expect(keys()).toEqual([`${id}.thumbnail.webp`])
    // They still take up room.
    expect(await photos.add('u1', picture)).toBe('storage_full')
    fail.mockReset()
    expect(await photos.removeFiles()).toBe(0)
    expect(keys()).toEqual([])
    await add()
    expectWhole()
  })

  it('that never answers, holds a removal up for a moment only', async () => {
    const { add, fail, photos } = makeServer()
    const { id } = await add()
    fail.mockImplementation(() => new Promise(() => undefined))
    expect(await photos.remove('u1', id)).toBe(true)
    expect(logged.join()).toContain('Files of deleted photos are left')
  })

  it('is not asked on and on by a sweep, and one file that fails does not stop the others', async () => {
    const { add, count, fail, photos } = makeServer()
    const added: OwnPhoto[] = []
    for (let index = 0; index < 25; index += 1) added.push(await add())
    photos.block('u1')
    fail.mockImplementation((call) => {
      if (call === 'delete') throw new Error('down')
    })
    expect(await photos.purge('u1')).toEqual({ deleted: 25, waiting: 25 })
    expect(fail.mock.calls.filter(([call]) => call === 'delete').length).toBeLessThanOrEqual(20)
    fail.mockImplementation((_call, key) => {
      if (key.startsWith(added[7]!.id)) throw new Error('only this one')
    })
    expect(await photos.removeFiles()).toBe(1)
    expect(count('own_photo_file')).toBe(1)
  })

  it('cannot open a photo, and says so', async () => {
    const { add, fail, photos } = makeServer()
    const { id } = await add()
    fail.mockRejectedValue(new Error('down'))
    expect(await photos.open('u1', id, 'photo')).toBe('photos_unavailable')
  })

  it('has lost a file, opens nothing, keeps the row and tells the owner', async () => {
    const { add, objects, photos } = makeServer()
    const { id } = await add()
    objects.clear()
    expect(await photos.open('u1', id, 'photo')).toBeUndefined()
    expect(photos.list('u1')).toHaveLength(1)
    expect(logged.join()).toContain('A photo has no file')
  })
})

describe('a photo that is there', () => {
  it('opens in both sizes', async () => {
    const { add, photos } = makeServer()
    const { id } = await add()
    expect(await photos.open('u1', id, 'photo')).toEqual({
      bytes: new Uint8Array(900),
      contentType: 'image/webp',
    })
    expect(await photos.open('u1', id, 'thumbnail')).toMatchObject({ bytes: new Uint8Array(100) })
  })

  it('is moved in view, by percent', async () => {
    const { add, photos } = makeServer()
    const { id } = await add()
    expect(photos.setFocus('u1', id, { x: 0, y: 99.5 })).toBe(true)
    expect(photos.list('u1')[0]?.focus).toEqual({ x: 0, y: 99.5 })
    for (const wrong of [-1, 101, Number.NaN, Infinity]) {
      expect(photos.setFocus('u1', id, { x: wrong, y: 1 })).toBe('invalid')
      expect(photos.setFocus('u1', id, { x: 1, y: wrong })).toBe('invalid')
    }
    expect(photos.list('u1')[0]?.focus).toEqual({ x: 0, y: 99.5 })
  })

  it('is as if it were not there for another account', async () => {
    const { add, fail, photos } = makeServer()
    const { id } = await add()
    fail.mockClear()
    for (const other of [id, 'own-none', '../own', '']) {
      expect(photos.list('u2')).toEqual([])
      expect(await photos.open('u2', other, 'photo')).toBeUndefined()
      expect(photos.setFocus('u2', other, { x: 1, y: 1 })).toBe(false)
      expect(await photos.remove('u2', other)).toBe(false)
    }
    expect(await photos.purge('u2')).toEqual({ deleted: 0, waiting: 0 })
    expect(fail).not.toHaveBeenCalled()
    expect(photos.list('u1')).toMatchObject([{ focus: { x: 50, y: 50 }, id }])
  })

  it('is kept after a Lapse, shown, moved and deleted, and none is added', async () => {
    const { add, entitlements, keys, photos } = makeServer()
    const { id } = await add()
    entitlements.revokeComplimentary('u1')
    expect(await photos.add('u1', picture)).toBe('not_paid')
    expect(photos.list('u1')).toHaveLength(1)
    expect(await photos.open('u1', id, 'photo')).toMatchObject({ contentType: 'image/webp' })
    expect(photos.setFocus('u1', id, { x: 1, y: 2 })).toBe(true)
    expect(await photos.remove('u1', id)).toBe(true)
    expect(keys()).toEqual([])
  })
})

describe('purge and block', () => {
  it('deletes all of one account and no other, and it may add again', async () => {
    const { add, keys, photos } = makeServer()
    await add()
    await add()
    const other = await add('u2')
    expect(await photos.purge('u1')).toEqual({ deleted: 2, waiting: 0 })
    expect(photos.list('u1')).toEqual([])
    expect(keys()).toEqual([`${other.id}.thumbnail.webp`, `${other.id}.webp`])
    await add()
  })

  it('stops the uploads of one account, keeps what it has, and is undone', async () => {
    const { add, photos } = makeServer()
    await add()
    expect(photos.block('u1')).toBe(true)
    expect(photos.block('u1')).toBe(false)
    expect(await photos.add('u1', picture)).toBe('blocked')
    expect(photos.list('u1')).toHaveLength(1)
    await add('u2')
    expect(photos.unblock('u1')).toBe(true)
    expect(photos.unblock('u1')).toBe(false)
    await add()
  })
})

describe('deleting the account', () => {
  const end = ({ clock, db, entitlements, photos }: ReturnType<typeof makeServer>) =>
    endAccount({ clock, db, entitlements, photos }, 'u1')

  it('takes the rows, the block and the files, and nothing of another account', async () => {
    const server = makeServer()
    await server.add()
    const other = await server.add('u2')
    server.photos.block('u1')
    expect(await end(server)).toBe('deleted')
    expect(server.count('own_photo')).toBe(1)
    expect(server.count('own_photo_block') + server.count('own_photo_file')).toBe(0)
    expect(server.keys()).toEqual([`${other.id}.thumbnail.webp`, `${other.id}.webp`])
  })

  it.each<[string, () => Promise<void>]>([
    ['refuses', () => Promise.reject(new Error('down'))],
    ['never answers', () => new Promise(() => undefined)],
  ])('is done when the store %s, and the files go later', async (_name, fail) => {
    const server = makeServer()
    await server.add()
    server.fail.mockImplementation(fail)
    expect(await end(server)).toBe('deleted')
    expect(server.db.prepare('SELECT id FROM user').all()).toEqual([{ id: 'u2' }])
    expect(server.count('own_photo')).toBe(0)
    // What is left to do does not say whose it was.
    expect(JSON.stringify(server.db.prepare('SELECT * FROM own_photo_file').all())).not.toMatch(
      /u1/,
    )
    server.fail.mockReset()
    await server.photos.removeFiles()
    expect(server.keys()).toEqual([])
  })

  it('leaves the photos when Stripe does not cancel', async () => {
    const server = makeServer()
    await server.add()
    server.entitlements.record({
      accountId: 'u1',
      cancelsAt: null,
      customerId: 'cus_1',
      endedAt: null,
      periodEnd: null,
      plan: 'monthly',
      refundedAt: null,
      status: 'active',
      subscriptionId: 'sub_1',
    })
    expect(await end(server)).toBe('billing_unavailable')
    expect(server.photos.list('u1')).toHaveLength(1)
    expect(server.keys()).toHaveLength(2)
  })

  it('happens after 12 months too, and the next sweep takes the files', async () => {
    const server = makeServer()
    await server.add()
    server.entitlements.revokeComplimentary('u1')
    server.db.exec("INSERT INTO settings_account VALUES ('u1', 0)")
    expect(deleteInactiveAccounts(server.db, server.time.now)).toBe(1)
    expect(server.count('own_photo')).toBe(0)
    expect(await server.photos.removeFiles()).toBe(0)
    expect(server.keys()).toEqual([])
  })
})

describe('with no store', () => {
  it('is off and says so, and what is there can still be deleted', async () => {
    const { count, fill, photos } = makeServer({ isOn: false })
    expect(photos.isOn).toBe(false)
    fill(2)
    expect(await photos.add('u1', picture)).toBe('photos_unavailable')
    expect(photos.list('u1')).toHaveLength(2)
    expect(await photos.open('u1', 'own-u1-0', 'photo')).toBe('photos_unavailable')
    expect(await photos.open('u2', 'own-u1-0', 'photo')).toBeUndefined()
    expect(await photos.remove('u1', 'own-u1-0')).toBe(true)
    expect(await photos.purge('u1')).toEqual({ deleted: 1, waiting: 2 })
    expect(count('own_photo_file')).toBe(2)
  })
})

it('ends a sweep when it is told to, and leaves the database alone', async () => {
  const { add, db, fail, photos } = makeServer()
  await add()
  let answer = () => undefined as void
  fail.mockImplementation((call) =>
    call === 'delete'
      ? new Promise((resolve) => {
          answer = resolve
        })
      : undefined,
  )
  db.exec('DELETE FROM own_photo')
  const stopping = new AbortController()
  const sweep = photos.removeFiles(stopping.signal)
  stopping.abort()
  await sweep
  db.close()
  answer()
  await new Promise((resolve) => setImmediate(resolve))
})

it('does not have a restored database bring back the photos of a deleted account', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'lander-photos-'))
  try {
    const path = join(directory, 'lander.sqlite')
    const db = openDatabase(path)
    db.exec(`CREATE TABLE user (id TEXT PRIMARY KEY); INSERT INTO user VALUES ('u1')`)
    new Photos({ db, entitlements: new Entitlements(db), totalBytes: 1 })
    db.exec(`INSERT INTO own_photo (id, user_id, bytes, width, height, created_at)
             VALUES ('own-1', 'u1', 1, 1, 1, '2026-01-01')`)
    db.close()
    const dump = gzipSync(readFileSync(path))
    const deleted = JSON.stringify([{ deletedAt: '2027-01-01T00:00:00.000Z', id: 'u1' }])
    const targetPath = join(directory, 'restored.sqlite')
    await restoreDump('dumps/lander-20270101T031700Z.db.gz', {
      liveDatabasePath: path,
      objectStore: {
        ...makeStore().store,
        get: async (key) => (key.startsWith('dumps/') ? dump : new TextEncoder().encode(deleted)),
      },
      targetPath,
    })
    const restored = new DatabaseSync(targetPath)
    databases.push(restored)
    expect(restored.prepare('SELECT * FROM own_photo').all()).toEqual([])
    // Should its files still be there, the next sweep takes them.
    expect(restored.prepare('SELECT photo_id FROM own_photo_file').all()).toEqual([
      { photo_id: 'own-1' },
    ])
  } finally {
    rmSync(directory, { force: true, recursive: true })
  }
})

describe('the sweep', () => {
  const go = () => new AbortController().signal
  const stray = 'own-00000000-0000-4000-8000-000000000000'
  /** Three photos, so that one that is wrong is not most of them. */
  const makeThree = async () => {
    const server = makeServer()
    const added = [await server.add(), await server.add(), await server.add()]
    return { ...server, added }
  }

  it('deletes the files that no photo has, and leaves what is not ours', async () => {
    const { count, keys, objects, photos } = await makeThree()
    const before = keys()
    for (const key of [`${stray}.webp`, `${stray}.thumbnail.webp`, 'notes.txt', `${stray}.txt`]) {
      objects.set(key, { value: picture })
    }
    await photos.sweep(go())
    expect(keys()).toEqual([...before, `${stray}.txt`, 'notes.txt'].sort())
    expect(count('own_photo')).toBe(3)
    expect(count('own_photo_file')).toBe(0)
  })

  it.each(['.webp', '.thumbnail.webp'])('deletes a photo that lacks its %s', async (end) => {
    const { added, expectWhole, keys, objects, photos } = await makeThree()
    objects.delete(`${added[1]!.id}${end}`)
    await photos.sweep(go())
    expect(photos.list('u1').map(({ id }) => id)).toEqual([added[0]!.id, added[2]!.id])
    expect(keys()).toHaveLength(4)
    expectWhole()
  })

  it('deletes nothing when most files are of no photo, and says so', async () => {
    const { db, keys, photos } = await makeThree()
    db.exec('DROP TRIGGER own_photo_deleted; DELETE FROM own_photo WHERE seq > 1')
    await photos.sweep(go())
    expect(keys()).toHaveLength(6)
    expect(logged.join()).toContain('Most files are of no photo here')
  })

  it('deletes nothing when most photos have no file, and says so', async () => {
    const { objects, photos } = await makeThree()
    objects.clear()
    await photos.sweep(go())
    expect(photos.list('u1')).toHaveLength(3)
    expect(logged.join()).toContain('Most photos have no file')
  })

  it('leaves a photo that is added while it asks for the list, and an upload under way', async () => {
    const { add, expectWhole, fail, images, photos } = await makeThree()
    fail.mockImplementation(async (call) => {
      if (call === 'list') await add()
    })
    await photos.sweep(go())
    // One is in the list and the other is not.
    expect(photos.list('u1')).toHaveLength(5)
    expectWhole()
    fail.mockReset()

    // Its files are there, and its row is not yet.
    let swept = false
    fail.mockImplementation(async (call, key) => {
      if (call !== 'put' || !key.includes('thumbnail') || swept) return
      swept = true
      await photos.sweep(go())
    })
    expect(images.answer).not.toBeTypeOf('string')
    await add()
    expect(swept).toBe(true)
    expect(photos.list('u1')).toHaveLength(6)
    expectWhole()
  })

  it('also deletes the files of photos that were deleted', async () => {
    const { added, fail, keys, photos } = await makeThree()
    fail.mockImplementation((call) => {
      if (call === 'delete') throw new Error('down')
    })
    for (const { id } of added.slice(1)) await photos.remove('u1', id)
    expect(keys()).toHaveLength(6)
    fail.mockReset()
    logged = []
    await photos.sweep(go())
    expect(keys()).toHaveLength(2)
    expect(logged).toEqual([])
  })

  it('changes nothing when there is no list, or it is told to stop meanwhile', async () => {
    const { db, fail, objects, photos } = await makeThree()
    objects.clear()
    fail.mockRejectedValue(new Error('down'))
    await expect(photos.sweep(go())).rejects.toThrow('down')
    const stopping = new AbortController()
    fail.mockReturnValue(new Promise(() => undefined))
    const swept = photos.sweep(stopping.signal)
    stopping.abort(new Error('stopping'))
    const prepare = vi.spyOn(db, 'prepare')
    await expect(swept).rejects.toThrow('stopping')
    expect(prepare).not.toHaveBeenCalled()
  })

  it('does nothing when own photos are off', async () => {
    const { fill, photos } = makeServer({ isOn: false })
    fill(3)
    await photos.sweep(go())
    expect(photos.list('u1')).toHaveLength(3)
  })
})
