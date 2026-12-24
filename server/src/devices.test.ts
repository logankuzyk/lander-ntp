import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'

import { Devices, parseUserAgent } from './devices.js'

const databases: DatabaseSync[] = []
const now = new Date('2026-01-01T00:00:00.000Z')

function makeDevices(clock: { now: () => Date } = { now: () => now }, limit = () => 3) {
  const db = new DatabaseSync(':memory:')
  databases.push(db)
  db.exec(`
    CREATE TABLE session (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      token TEXT NOT NULL,
      expiresAt TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      userAgent TEXT,
      ipAddress TEXT
    )
  `)
  return { db, devices: new Devices(db, limit, clock) }
}

function addSession(
  db: DatabaseSync,
  id: string,
  userId = 'user-1',
  createdAt = now,
  expiresAt = new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000),
) {
  db.prepare(
    `
    INSERT INTO session (id, userId, token, expiresAt, createdAt, updatedAt, userAgent, ipAddress)
    VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
  `,
  ).run(
    id,
    userId,
    `token-${id}`,
    expiresAt.toISOString(),
    createdAt.toISOString(),
    now.toISOString(),
    'Mozilla/5.0 Chrome/120.0.0.0',
  )
}

function addExpiredSession(db: DatabaseSync, id: string, userId = 'user-1') {
  const expired = new Date(now.getTime() - 1).toISOString()
  db.prepare(
    `
    INSERT INTO session (id, userId, token, expiresAt, createdAt, updatedAt, userAgent, ipAddress)
    VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
  `,
  ).run(id, userId, `token-${id}`, expired, expired, expired, null)
}

const minutes = (count: number) => new Date(now.getTime() + count * 60 * 1000)

/** Signs in `count` devices, a second apart, and gives the ids of those that wait for a place. */
function signIn(db: DatabaseSync, devices: Devices, count: number, name = 'd', userId = 'user-1') {
  return Array.from({ length: count }, (_, index) => `${name}${index + 1}`).filter((id, index) => {
    addSession(db, id, userId, new Date(now.getTime() + index * 1000))
    return devices.admit(userId, id)
  })
}

const sessions = (db: DatabaseSync, userId = 'user-1') =>
  db
    .prepare(
      'SELECT id, pending, createdAt, expiresAt FROM session WHERE userId = ? ORDER BY createdAt',
    )
    .all(userId) as { createdAt: string; expiresAt: string; id: string; pending: number }[]

const waiting = (db: DatabaseSync, userId = 'user-1') =>
  sessions(db, userId)
    .filter(({ pending }) => pending)
    .map(({ id }) => id)

afterEach(() => {
  for (const db of databases.splice(0)) db.close()
})

describe('Devices', () => {
  it('marks a fourth session pending and lists the first three as active', () => {
    const { db, devices } = makeDevices()
    for (const id of ['one', 'two', 'three']) {
      addSession(db, id)
      expect(devices.admit('user-1', id)).toBe(false)
    }
    addSession(db, 'four')

    expect(devices.admit('user-1', 'four')).toBe(true)
    expect(devices.list('user-1', 'four')).toMatchObject({
      devices: [
        { current: true, id: 'four' },
        { current: false, id: 'one' },
        { current: false, id: 'three' },
        { current: false, id: 'two' },
      ],
      pending: true,
    })
  })

  it('does not count expired sessions or sessions belonging to another account', () => {
    const { db, devices } = makeDevices()
    addExpiredSession(db, 'expired')
    for (const id of ['one', 'two']) addSession(db, id)
    for (const id of ['other-one', 'other-two', 'other-three']) addSession(db, id, 'other-user')
    addSession(db, 'current')

    expect(devices.admit('user-1', 'current')).toBe(false)
  })

  it('keeps a pending session for fifteen minutes, then removes it', () => {
    let currentTime = now
    const db = new DatabaseSync(':memory:')
    databases.push(db)
    db.exec(`
      CREATE TABLE session (
        id TEXT PRIMARY KEY,
        userId TEXT NOT NULL,
        token TEXT NOT NULL,
        expiresAt TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        userAgent TEXT,
        ipAddress TEXT
      )
    `)
    const devices = new Devices(db, () => 3, { now: () => currentTime })
    for (const id of ['one', 'two', 'three']) addSession(db, id)
    for (const id of ['one', 'two', 'three']) devices.admit('user-1', id)
    addSession(db, 'four')
    expect(devices.admit('user-1', 'four')).toBe(true)
    currentTime = new Date(now.getTime() + 15 * 60 * 1000 + 1)

    expect(devices.list('user-1', 'four')).toMatchObject({
      devices: expect.not.arrayContaining([expect.objectContaining({ id: 'four' })]),
      pending: false,
    })
  })

  it('keeps a pending session alive beyond fourteen minutes', () => {
    let currentTime = now
    const { db, devices } = makeDevices({ now: () => currentTime })
    for (const id of ['one', 'two', 'three']) addSession(db, id)
    for (const id of ['one', 'two', 'three']) devices.admit('user-1', id)
    addSession(db, 'four')
    devices.admit('user-1', 'four')
    currentTime = new Date(now.getTime() + 14 * 60 * 1000 + 1)

    expect(devices.list('user-1', 'four').pending).toBe(true)
  })

  it('removing a device from a pending session admits that session', () => {
    const { db, devices } = makeDevices()
    for (const id of ['one', 'two', 'three']) addSession(db, id)
    for (const id of ['one', 'two', 'three']) devices.admit('user-1', id)
    addSession(db, 'four')
    expect(devices.admit('user-1', 'four')).toBe(true)

    expect(devices.remove('user-1', 'one', 'four')).toBe(true)
    expect(devices.list('user-1', 'four').pending).toBe(false)
  })

  it('lets a waiting session in once another device has signed out by itself', () => {
    const { db, devices } = makeDevices()
    for (const id of ['one', 'two', 'three', 'four']) {
      addSession(db, id)
      devices.admit('user-1', id)
    }
    expect(devices.isPending('user-1', 'four')).toBe(true)

    db.prepare('DELETE FROM session WHERE id = ?').run('one')
    expect(devices.isPending('user-1', 'four')).toBe(false)
    expect(devices.list('user-1', 'four').pending).toBe(false)
  })

  it('gives a place that comes free to only one of two waiting sessions', () => {
    const { db, devices } = makeDevices()
    for (const id of ['one', 'two', 'three', 'four', 'five']) {
      addSession(db, id)
      devices.admit('user-1', id)
    }

    expect(devices.remove('user-1', 'one', 'two')).toBe(true)
    expect(devices.list('user-1', 'five').pending).toBe(false)
    expect(devices.isPending('user-1', 'four')).toBe(true)
  })

  it('keeps a promoted session active for sixty days from admission', () => {
    let currentTime = now
    const { db, devices } = makeDevices({ now: () => currentTime })
    for (const id of ['one', 'two', 'three']) addSession(db, id)
    for (const id of ['one', 'two', 'three']) devices.admit('user-1', id)
    addSession(db, 'four')
    devices.admit('user-1', 'four')
    currentTime = new Date(now.getTime() + 60_000)
    devices.remove('user-1', 'one', 'four')
    currentTime = new Date(currentTime.getTime() + 30 * 24 * 60 * 60 * 1000 + 1)

    expect(devices.list('user-1', 'four').devices.some(({ id }) => id === 'four')).toBe(true)
  })

  it('keeps a pending caller pending when another pending device is removed at capacity', () => {
    const { db, devices } = makeDevices()
    for (const id of ['one', 'two', 'three']) addSession(db, id)
    for (const id of ['one', 'two', 'three']) devices.admit('user-1', id)
    addSession(db, 'four')
    addSession(db, 'five')
    devices.admit('user-1', 'four')
    devices.admit('user-1', 'five')

    expect(devices.remove('user-1', 'four', 'five')).toBe(true)
    expect(devices.isPending('user-1', 'five')).toBe(true)
  })

  it('does not remove a device from another account', () => {
    const { db, devices } = makeDevices()
    addSession(db, 'mine')
    addSession(db, 'theirs', 'other-user')

    expect(devices.remove('user-1', 'theirs', 'mine')).toBe(false)
    expect(devices.list('other-user', 'theirs').devices).toHaveLength(1)
  })

  it('keeps the reviewer admitted by removing the oldest session', () => {
    const { db, devices } = makeDevices()
    addSession(db, 'oldest', 'user-1', new Date(now.getTime() - 3_000))
    addSession(db, 'middle', 'user-1', new Date(now.getTime() - 2_000))
    addSession(db, 'newest', 'user-1', new Date(now.getTime() - 1_000))
    for (const id of ['oldest', 'middle', 'newest']) devices.admit('user-1', id)
    addSession(db, 'reviewer')

    expect(devices.admit('user-1', 'reviewer', true)).toBe(false)
    expect(devices.list('user-1', 'reviewer')).toMatchObject({
      devices: [
        { current: true, id: 'reviewer' },
        { current: false, id: 'newest' },
        { current: false, id: 'middle' },
      ],
      pending: false,
    })
  })

  it('does not remove an expired device', () => {
    const { db, devices } = makeDevices()
    addSession(db, 'current')
    addExpiredSession(db, 'expired')

    expect(devices.remove('user-1', 'expired', 'current')).toBe(false)
  })

  it('drops a pending session at the fifteen-minute age boundary', () => {
    let currentTime = now
    const { db, devices } = makeDevices({ now: () => currentTime })
    for (const id of ['one', 'two', 'three']) addSession(db, id)
    for (const id of ['one', 'two', 'three']) devices.admit('user-1', id)
    addSession(db, 'four')
    currentTime = new Date(now.getTime() + 1)
    devices.admit('user-1', 'four')
    currentTime = new Date(now.getTime() + 15 * 60 * 1000)

    expect(devices.list('user-1', 'four').pending).toBe(false)
    expect(devices.list('user-1', 'four').devices.some(({ id }) => id === 'four')).toBe(false)
  })

  it.each([3, 10])('takes the limit it is given: %i', (limit) => {
    const { db, devices } = makeDevices(undefined, () => limit)

    expect(signIn(db, devices, limit + 1)).toEqual([`d${limit + 1}`])
    expect(devices.list('user-1', `d${limit + 1}`)).toMatchObject({
      limit,
      mustRemove: 1,
      pending: true,
    })
    expect(devices.list('user-1', 'd1')).toMatchObject({ limit, mustRemove: 0, pending: false })
  })

  it('asks for the limit of the account that signs in', () => {
    const db = makeDevices().db
    const devices = new Devices(db, (userId) => (userId === 'paid' ? 10 : 3), { now: () => now })

    expect(signIn(db, devices, 4, 'paid-', 'paid')).toEqual([])
    expect(signIn(db, devices, 4, 'free-', 'free')).toEqual(['free-4'])
  })

  it('says how many devices to remove, and lets a device in only once it fits', () => {
    let limit = 10
    const { db, devices } = makeDevices(undefined, () => limit)
    signIn(db, devices, 7)
    limit = 3
    expect(sessions(db)).toHaveLength(7)
    expect(signIn(db, devices, 2, 'new')).toEqual(['new1', 'new2'])

    for (const [index, mustRemove] of [5, 4, 3, 2, 1].entries()) {
      expect(devices.list('user-1', 'new1')).toMatchObject({ limit: 3, mustRemove, pending: true })
      devices.remove('user-1', `d${index + 1}`, 'new1')
    }
    expect(devices.list('user-1', 'new1')).toMatchObject({ mustRemove: 0, pending: false })
    expect(waiting(db)).toEqual(['new2'])
    expect(devices.list('user-1', 'new2').mustRemove).toBe(1)
  })

  it('lets a waiting device in as soon as the limit has risen', () => {
    let limit = 3
    const { db, devices } = makeDevices(undefined, () => limit)
    signIn(db, devices, 4)
    limit = 10

    expect(devices.list('user-1', 'd4')).toMatchObject({ mustRemove: 0, pending: false })
  })

  it.each([
    ['at the free limit', 3, 3, 3],
    ['at the paid limit', 10, 10, 10],
    ['under the paid limit', 10, 4, 5],
    ['over the limit after a Lapse', 3, 7, 7],
  ])('never has the reviewer wait: %s', (_name, limit, before, after) => {
    let current = 10
    const { db, devices } = makeDevices(undefined, () => current)
    signIn(db, devices, before)
    current = limit
    addSession(db, 'reviewer', 'user-1', minutes(1))

    expect(devices.admit('user-1', 'reviewer', true)).toBe(false)
    expect(sessions(db)).toHaveLength(after)
    expect(waiting(db)).toEqual([])
  })

  describe('reconcile', () => {
    /** Three devices in and `count` that wait, with room for `limit` from now on. */
    function makeWaiting(count: number, limit: number) {
      const time = { limit: 3, now }
      const made = makeDevices({ now: () => time.now }, () => time.limit)
      expect(signIn(made.db, made.devices, 3 + count)).toHaveLength(count)
      time.limit = limit
      return { ...made, time }
    }

    it('lets in as many as fit, oldest first, for the whole life of a session', () => {
      const { db, devices, time } = makeWaiting(4, 5)
      // The ids say the reverse of the ages.
      db.exec("UPDATE session SET id = 'z4' WHERE id = 'd4'")
      time.now = minutes(5)
      devices.reconcile('user-1')

      expect(waiting(db)).toEqual(['d6', 'd7'])
      const letIn = sessions(db).filter(({ id }) => ['d5', 'z4'].includes(id))
      const sixtyDays = new Date(minutes(5).getTime() + 60 * 24 * 60 * 60 * 1000).toISOString()
      expect(letIn.map(({ expiresAt }) => expiresAt)).toEqual([sixtyDays, sixtyDays])
    })

    it('changes nothing the second time', () => {
      const { db, devices, time } = makeWaiting(4, 5)
      devices.reconcile('user-1')
      const after = sessions(db)
      time.now = minutes(1)
      devices.reconcile('user-1')

      expect(sessions(db)).toEqual(after)
    })

    it('lets nobody in who has waited too long', () => {
      const { db, devices, time } = makeWaiting(2, 10)
      // Better Auth moves the end of a session on when it is used, so its age counts too. Here d4 is
      // too old and d5, a second younger, has expired.
      db.prepare("UPDATE session SET expiresAt = ? WHERE id = 'd4'").run(minutes(999).toISOString())
      time.now = new Date(minutes(15).getTime() + 3_000)
      devices.reconcile('user-1')

      expect(waiting(db)).toEqual(['d4', 'd5'])
    })

    it('does not count devices that have expired', () => {
      const { db, devices } = makeWaiting(1, 3)
      db.prepare("UPDATE session SET expiresAt = ? WHERE id = 'd1'").run(now.toISOString())
      devices.reconcile('user-1')

      expect(waiting(db)).toEqual([])
    })

    it('touches no other account', () => {
      const { db, devices, time } = makeWaiting(1, 3)
      signIn(db, devices, 4, 'other', 'other-user')
      // Room for the ones that wait in both accounts.
      time.limit = 10
      addExpiredSession(db, 'other-expired', 'other-user')
      const others = sessions(db, 'other-user')
      devices.reconcile('user-1')

      expect(waiting(db)).toEqual([])
      expect(waiting(db, 'other-user')).toEqual(['other4'])
      expect(sessions(db, 'other-user')).toEqual(others)
    })

    it('signs nobody out when there are more than the limit', () => {
      const { db, devices } = makeWaiting(1, 1)
      const before = sessions(db)
      devices.reconcile('user-1')

      expect(sessions(db)).toEqual(before)
    })

    it('lets in all that fit or, when it fails, none', () => {
      const { db, devices } = makeWaiting(2, 10)
      db.exec(`CREATE TRIGGER refuse BEFORE UPDATE ON session WHEN old.id = 'd5'
        BEGIN SELECT RAISE(ABORT, 'refused'); END`)
      expect(() => devices.reconcile('user-1')).toThrow('refused')
      expect(waiting(db)).toEqual(['d4', 'd5'])

      db.exec('DROP TRIGGER refuse')
      devices.reconcile('user-1')
      expect(waiting(db)).toEqual([])
    })
  })

  it.each([
    [
      'Chrome Windows',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0',
      'Chrome',
      'Windows',
    ],
    [
      'Edge macOS',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/120.0.0.0 Edg/120.0.0.0',
      'Edge',
      'macOS',
    ],
    [
      'Firefox Linux',
      'Mozilla/5.0 (X11; Linux x86_64; rv:120.0) Firefox/120.0',
      'Firefox',
      'Linux',
    ],
    ['Chrome Android', 'Mozilla/5.0 (Linux; Android 14) Chrome/120.0.0.0', 'Chrome', 'Android'],
    ['ChromeOS', 'Mozilla/5.0 (X11; CrOS x86_64 15662.0.0) Chrome/120.0.0.0', 'Chrome', 'ChromeOS'],
    ['unknown', 'unrecognized agent', 'Unknown', 'Unknown'],
  ])('reduces %s user agents', (_name, value, browser, os) => {
    expect(parseUserAgent(value)).toEqual({ browser, os })
  })
})
