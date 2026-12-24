import { describe, expect, it } from 'vitest'

import { seededRandom } from '@/test/fixtures'

import {
  choosePhoto,
  FREQUENCIES,
  type Frequency,
  msUntilAdvance,
  nextPhoto,
  photoForSettings,
  photoForVisit,
  type PhotoIds,
  type PhotoSettings,
  type PhotoState,
  shouldAdvance,
} from './rotation'

const T0 = Date.parse('2026-09-11T10:00:00Z')
const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

const state = (overrides: Partial<PhotoState> = {}): PhotoState => ({
  bag: ['b', 'c'],
  currentId: 'a',
  shownAt: T0,
  ...overrides,
})

const INTERVALS: [Frequency, number][] = [
  ['30s', 30 * SECOND],
  ['1m', MINUTE],
  ['5m', 5 * MINUTE],
  ['15m', 15 * MINUTE],
  ['1h', HOUR],
  ['6h', 6 * HOUR],
  ['12h', 12 * HOUR],
]

describe('shouldAdvance', () => {
  it.each(FREQUENCIES)('%s advances when nothing has been shown yet', (frequency) => {
    expect(shouldAdvance(frequency, null, T0)).toBe(true)
    expect(shouldAdvance(frequency, state({ currentId: null }), T0)).toBe(true)
  })

  it('off never advances', () => {
    expect(shouldAdvance('off', state(), T0 + 365 * 24 * HOUR)).toBe(false)
  })

  it('every-visit always advances', () => {
    expect(shouldAdvance('every-visit', state(), T0)).toBe(true)
  })

  it.each(INTERVALS)('%s advances exactly at its boundary', (frequency, interval) => {
    expect(shouldAdvance(frequency, state(), T0 + interval - 1)).toBe(false)
    expect(shouldAdvance(frequency, state(), T0 + interval)).toBe(true)
    expect(shouldAdvance(frequency, state(), T0 + interval + 1)).toBe(true)
  })

  it('daily advances at the next local midnight', () => {
    const lateNight = state({ shownAt: new Date(2026, 8, 11, 23, 59, 59).getTime() })
    expect(
      shouldAdvance('daily', lateNight, new Date(2026, 8, 11, 23, 59, 59, 999).getTime()),
    ).toBe(false)
    expect(shouldAdvance('daily', lateNight, new Date(2026, 8, 12, 0, 0, 0).getTime())).toBe(true)

    const earlyMorning = state({ shownAt: new Date(2026, 8, 11, 0, 0, 0).getTime() })
    expect(shouldAdvance('daily', earlyMorning, new Date(2026, 8, 11, 23, 59, 59).getTime())).toBe(
      false,
    )
  })
})

describe('msUntilAdvance', () => {
  it('has no timer for off and every-visit', () => {
    expect(msUntilAdvance('off', state(), T0)).toBeNull()
    expect(msUntilAdvance('every-visit', state(), T0)).toBeNull()
  })

  it('returns the time left, clamped at zero', () => {
    expect(msUntilAdvance('30s', state(), T0 + 10 * SECOND)).toBe(20 * SECOND)
    expect(msUntilAdvance('30s', state(), T0 + HOUR)).toBe(0)
  })

  it('counts down to local midnight for daily', () => {
    const shownAt = new Date(2026, 8, 11, 22, 0, 0).getTime()
    expect(msUntilAdvance('daily', state({ shownAt }), shownAt)).toBe(2 * HOUR)
  })
})

describe('nextPhoto', () => {
  const ids = ['a', 'b', 'c', 'd', 'e']

  it('shows every photo once before any repeats', () => {
    const random = seededRandom(42)
    let current: PhotoState | null = null
    const shown: string[] = []
    for (let i = 0; i < ids.length * 4; i++) {
      current = nextPhoto(current, ids, T0 + i, random)
      shown.push(current.currentId as string)
    }

    for (let cycle = 0; cycle < 4; cycle++) {
      const block = shown.slice(cycle * ids.length, (cycle + 1) * ids.length)
      expect([...block].sort()).toEqual(ids)
    }
    // No immediate repeats, including across bag boundaries.
    shown.slice(1).forEach((id, i) => expect(id).not.toBe(shown[i]))
  })

  it('takes the head of the bag and records when it was shown', () => {
    expect(nextPhoto(state(), ids, T0 + 5)).toEqual({ bag: ['c'], currentId: 'b', shownAt: T0 + 5 })
  })

  it('refills the bag as soon as it empties so the upcoming photo is known', () => {
    const next = nextPhoto(state({ bag: ['b'] }), ids, T0, seededRandom(1))
    expect(next.currentId).toBe('b')
    expect([...next.bag].sort()).toEqual(ids)
    expect(next.bag[0]).not.toBe('b')
  })

  it('skips ids that are no longer in the manifest', () => {
    const next = nextPhoto(state({ bag: ['gone', 'c', 'also-gone'] }), ids, T0)
    expect(next).toMatchObject({ currentId: 'c' })
    expect(next.bag).not.toContain('gone')
  })

  it('refills when every queued id has left the manifest', () => {
    const next = nextPhoto(state({ bag: ['y', 'z'], currentId: 'x' }), ids, T0, seededRandom(7))
    expect(ids).toContain(next.currentId)
  })

  it('works with a single photo', () => {
    const next = nextPhoto(null, ['only'], T0)
    expect(next).toEqual({ bag: ['only'], currentId: 'only', shownAt: T0 })
    expect(nextPhoto(next, ['only'], T0 + 1).currentId).toBe('only')
  })

  it('shows nothing when the manifest is empty', () => {
    expect(nextPhoto(state(), [], T0)).toEqual({ bag: [], currentId: null, shownAt: T0 })
  })
})

describe('choosePhoto', () => {
  const ids = ['a', 'b', 'c', 'd']

  it('shows the photo now and takes it out of the bag', () => {
    expect(choosePhoto(state({ bag: ['b', 'c', 'd'] }), 'c', ids, T0 + 5)).toEqual({
      bag: ['b', 'd'],
      currentId: 'c',
      shownAt: T0 + 5,
    })
  })

  it('refills the bag when the chosen photo was the last one in it', () => {
    const chosen = choosePhoto(state({ bag: ['b'] }), 'b', ids, T0, seededRandom(3))
    expect(chosen?.currentId).toBe('b')
    expect([...(chosen?.bag ?? [])].sort()).toEqual(ids)
    expect(chosen?.bag[0]).not.toBe('b')
  })

  it('works before any photo has been shown', () => {
    const chosen = choosePhoto(null, 'd', ids, T0, seededRandom(5))
    expect(chosen?.currentId).toBe('d')
    expect(chosen?.bag[0]).not.toBe('d')
  })

  it('drops ids that have left the manifest', () => {
    expect(choosePhoto(state({ bag: ['gone', 'c'] }), 'b', ids, T0)?.bag).toEqual(['c'])
  })

  it('ignores a photo that is not in the manifest', () => {
    const current = state()
    expect(choosePhoto(current, 'gone', ids, T0)).toBe(current)
    expect(choosePhoto(null, 'gone', ids, T0)).toBeNull()
  })
})

describe('photoForVisit', () => {
  const ids = ['a', 'b', 'c']

  it('picks a photo on the first visit', () => {
    expect(photoForVisit('off', null, ids, T0).currentId).not.toBeNull()
  })

  it('keeps the pinned photo when off', () => {
    const pinned = state()
    expect(photoForVisit('off', pinned, ids, T0 + 24 * HOUR)).toBe(pinned)
  })

  it('moves on every visit', () => {
    expect(photoForVisit('every-visit', state(), ids, T0)).toMatchObject({ currentId: 'b' })
  })

  it('keeps the photo until an interval has passed', () => {
    const current = state()
    expect(photoForVisit('1h', current, ids, T0 + HOUR - 1)).toBe(current)
    expect(photoForVisit('1h', current, ids, T0 + HOUR)).toMatchObject({
      currentId: 'b',
      shownAt: T0 + HOUR,
    })
  })

  it('moves on when the current photo left the manifest, even when off', () => {
    expect(photoForVisit('off', state({ currentId: 'gone' }), ids, T0)).toMatchObject({
      currentId: 'b',
    })
  })
})

describe('photoForSettings', () => {
  const ids = { all: ['a', 'b', 'c', 'd'], pool: ['c', 'd'] }
  const cycling = (frequency: Frequency = '1h'): PhotoSettings => ({
    frequency,
    mode: 'cycle',
    pinnedId: null,
    tags: ['water'],
  })
  const pinned = (pinnedId: string | null): PhotoSettings => ({
    frequency: '1h',
    mode: 'pinned',
    pinnedId,
    tags: ['water'],
  })

  it('shows the pinned photo, even outside the pool', () => {
    expect(photoForSettings(pinned('a'), state({ currentId: 'c' }), ids, T0, true)).toMatchObject({
      currentId: 'a',
      shownAt: T0,
    })
  })

  it('keeps the state when the pinned photo is already showing', () => {
    const current = state({ currentId: 'b' })
    expect(photoForSettings(pinned('b'), current, ids, T0 + 24 * HOUR, true)).toBe(current)
  })

  it('keeps the photo on screen when pinned without one, or to one that has left', () => {
    const current = state({ currentId: 'b' })
    expect(photoForSettings(pinned(null), current, ids, T0 + 24 * HOUR, true)).toBe(current)
    expect(photoForSettings(pinned('gone'), current, ids, T0, false)).toBe(current)
  })

  it('follows the frequency on a visit, drawing from the pool', () => {
    const current = state({ bag: ['a', 'd'], currentId: 'c' })
    expect(photoForSettings(cycling('1h'), current, ids, T0 + HOUR - 1, true)).toBe(current)
    expect(photoForSettings(cycling('1h'), current, ids, T0 + HOUR, true)).toMatchObject({
      currentId: 'd',
    })
  })

  it('keeps a photo from the pool when the settings change', () => {
    const current = state({ currentId: 'd' })
    expect(photoForSettings(cycling('every-visit'), current, ids, T0, false)).toBe(current)
  })

  it('moves on when the pool no longer has the photo', () => {
    const next = photoForSettings(cycling(), state({ currentId: 'a' }), ids, T0, false)
    expect(ids.pool).toContain(next.currentId)
  })
})

describe('own photos in the bag', () => {
  const lander = ['a', 'b', 'c', 'd']
  const own = ['own-1', 'own-2']
  const both = [...lander, ...own]
  /** Shows this many photos, one after another. */
  const draws = (count: number, from: PhotoState | null, ids: string[], random: () => number) => {
    const shown: string[] = []
    let now = from
    for (let draw = 0; draw < count; draw += 1) {
      now = nextPhoto(now, ids, T0, random)
      shown.push(now.currentId!)
    }
    return { now, shown }
  }

  it('gives every photo of both the same chance', () => {
    const { shown } = draws(6 * 200, null, both, seededRandom(1))
    for (const id of both) expect(shown.filter((other) => other === id)).toHaveLength(200)
    // And not always at the same place in a round.
    const places = new Set(
      Array.from({ length: 200 }, (_, at) => shown.slice(at * 6, at * 6 + 6).indexOf('own-1')),
    )
    expect(places.size).toBe(6)
  })

  it('has a photo that is new to a round come at any place in what is left of it', () => {
    const random = seededRandom(2)
    const places = new Map<number, number>()
    for (let round = 0; round < 600; round += 1) {
      const { now } = draws(1, null, lander, random)
      const { shown } = draws(4, now, [...lander, 'own-1'], random)
      expect(new Set([now?.currentId, ...shown]).size).toBe(5)
      const at = shown.indexOf('own-1')
      places.set(at, (places.get(at) ?? 0) + 1)
    }
    expect([...places.keys()].sort()).toEqual([0, 1, 2, 3])
    for (const count of places.values()) expect(count).toBeGreaterThan(100)
  })

  it('deals the bag again when Lander’s photos join own ones', () => {
    const { now } = draws(1, null, ['own-1', 'own-2', 'own-3'], seededRandom(3))
    const next = nextPhoto(now, [...lander, 'own-1', 'own-2', 'own-3'], T0, seededRandom(3))
    expect(next.bag).toHaveLength(6)
  })

  it('writes nothing about own photos without any', () => {
    expect(nextPhoto(null, lander, T0, seededRandom(1))).not.toHaveProperty('dealt')
  })

  it('passes over one that is not ready, which keeps its turn', () => {
    const state = { bag: ['own-1', 'a', 'b'], currentId: 'c', shownAt: T0 }
    const ready = new Set(lander)
    const isReady = (id: string) => ready.has(id)
    const next = nextPhoto(state, both, T0, () => 0.99, { isReady, standIn: lander })
    expect(next).toMatchObject({ bag: ['own-1', 'b', 'own-2'], currentId: 'a' })
    ready.add('own-1')
    expect(nextPhoto(next, both, T0, () => 0.99, { isReady }).currentId).toBe('own-1')
  })

  it('shows those that are ready again before it shows a stand-in', () => {
    const state = {
      bag: ['own-3'],
      currentId: 'own-1',
      dealt: { mixed: false, own: ['own-1', 'own-2', 'own-3'] },
      shownAt: T0,
    }
    const ids = ['own-1', 'own-2', 'own-3']
    const draw = (ready: string[]) =>
      nextPhoto(state, ids, T0, Math.random, {
        isReady: (id) => ready.includes(id),
        standIn: lander,
      })
    expect(draw(['own-1', 'own-2'])).toMatchObject({ bag: ['own-3'], currentId: 'own-2' })
    expect(draw(['own-1']).currentId).toBe('own-1')
    const none = draw([])
    expect(none.bag).toEqual(['own-3'])
    expect(lander).toContain(none.currentId)
  })

  const mine = (ready: string[], pool = own): PhotoIds => ({
    all: both,
    held: pool,
    isReady: (id) => !id.startsWith('own-') || ready.includes(id),
    pool,
    standIn: lander,
  })
  const settings = (over: Partial<PhotoSettings> = {}): PhotoSettings => ({
    frequency: 'daily',
    mode: 'cycle',
    pinnedId: null,
    tags: [],
    ...over,
  })

  it('keeps a stand-in until an own photo is ready, with the bag dealt for it', () => {
    const state = { bag: ['b'], currentId: 'a', shownAt: T0 }
    for (const visit of [true, false]) {
      const kept = photoForSettings(settings(), state, mine([]), T0, visit)
      expect(kept.currentId).toBe('a')
      expect([...kept.bag].sort()).toEqual(own)
      // Nothing more to change.
      expect(photoForSettings(settings(), kept, mine([]), T0, visit)).toBe(kept)
      expect(photoForSettings(settings(), kept, mine(['own-2']), T0, visit).currentId).toBe('own-2')
    }
  })

  it('skips a held photo that is not here, and goes back to it once it is', () => {
    const held = settings({ mode: 'pinned', pinnedId: 'own-1' })
    const state = { bag: ['b'], currentId: 'a', shownAt: T0 }
    expect(photoForSettings(held, state, mine([]), T0, true)).toBe(state)
    expect(photoForSettings(held, state, mine(['own-1']), T0, false).currentId).toBe('own-1')
    // One that was deleted, and was showing.
    const gone = { ...mine(['own-2']), all: [...lander, 'own-2'], held: lander }
    const next = photoForSettings(held, { ...state, currentId: 'own-1' }, gone, T0, false)
    expect(lander).toContain(next.currentId)
  })

  it('keeps one picked by hand while it is here', () => {
    const picked = { bag: ['b'], currentId: 'own-1', pickedByUser: true as const, shownAt: T0 }
    const ids = mine(['own-1'], lander)
    expect(photoForSettings(settings(), picked, ids, T0, true)).toBe(picked)
    expect(photoForSettings(settings(), picked, mine([], lander), T0, true).currentId).toBe('b')
  })
})
