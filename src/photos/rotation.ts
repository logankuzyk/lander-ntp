import { isOwnId } from './own/id'

/** How often cycling moves on to a new photo. */
export const FREQUENCIES = [
  'every-visit',
  '30s',
  '1m',
  '5m',
  '15m',
  '1h',
  '6h',
  '12h',
  'daily',
] as const

export type Frequency = (typeof FREQUENCIES)[number]

/** What the rotation runs at: the cycling frequency, or `off` while a photo is pinned. */
export type Pace = 'off' | Frequency

/** The photo settings (settings.photos). */
export type PhotoSettings = {
  /** How fast to cycle. Kept while a photo is pinned, for when cycling resumes. */
  frequency: Frequency
  /** Cycle through photos, or keep one on screen. */
  mode: 'cycle' | 'pinned'
  /** The photo to keep while pinned. Null keeps whichever photo is showing. */
  pinnedId: string | null
  /** Only cycle photos with one of these tag slugs; empty for all of them. Kept while a
   * photo is pinned, for when cycling resumes. */
  tags: string[]
}

export const paceOf = (photos: PhotoSettings): Pace =>
  photos.mode === 'pinned' ? 'off' : photos.frequency

export type PhotoState = {
  /**
   * Shuffle bag of upcoming ids; `bag[0]` is next. Refilled as soon as it empties, so the
   * upcoming photo is always known (for preloading).
   */
  bag: string[]
  currentId: string | null
  /** The own photos that have been in the bag, and whether Lander's were with them. */
  dealt?: { mixed: boolean; own: string[] }
  /** A gallery selection stays visible until its scheduled advance, even outside the pool. */
  pickedByUser?: true
  /** Epoch ms when the current photo was first shown. */
  shownAt: number
}

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

const INTERVALS: Partial<Record<Pace, number>> = {
  '1h': HOUR,
  '1m': MINUTE,
  '5m': 5 * MINUTE,
  '6h': 6 * HOUR,
  '12h': 12 * HOUR,
  '15m': 15 * MINUTE,
  '30s': 30 * SECOND,
}

/**
 * When the current photo is due to change, or null for modes that don't change on a timer
 * (`off`, `every-visit`). `daily` changes at the next local midnight.
 */
export function nextAdvanceAt(frequency: Pace, state: PhotoState): number | null {
  if (frequency === 'daily') {
    const midnight = new Date(state.shownAt)
    midnight.setHours(24, 0, 0, 0)
    return midnight.getTime()
  }
  const interval = INTERVALS[frequency]
  return interval === undefined ? null : state.shownAt + interval
}

/** Whether a new visit (or a due timer) should move on from the current photo. */
export function shouldAdvance(frequency: Pace, state: PhotoState | null, now: number): boolean {
  if (!state?.currentId) return true
  if (frequency === 'off') return false
  if (frequency === 'every-visit') return true
  const at = nextAdvanceAt(frequency, state)
  return at !== null && now >= at
}

/** Delay for the in-tab timer, or null when the frequency has no timer. */
export function msUntilAdvance(frequency: Pace, state: PhotoState, now: number): number | null {
  const at = nextAdvanceAt(frequency, state)
  return at === null ? null : Math.max(0, at - now)
}

function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j] as T, out[i] as T]
  }
  return out
}

function refill(ids: readonly string[], last: string | null, random: () => number): string[] {
  const bag = shuffle([...new Set(ids)], random)
  // Never show the same photo twice in a row across a bag boundary.
  if (bag.length > 1 && bag[0] === last) {
    ;[bag[0], bag[bag.length - 1]] = [bag[bag.length - 1] as string, bag[0]]
  }
  return bag
}

/** What a draw needs to know of own photos, whose files have to be here before they can show. */
export type DrawOptions = {
  isReady?: (id: string) => boolean
  /** Drawn from while no photo in the pool is ready. */
  standIn?: readonly string[]
}

const always = () => true

/**
 * The bag for these ids. An own photo that is new to it goes to a place at random among those still
 * to come, and Lander's photos, too many to do that with, have the bag dealt again.
 */
function deal(
  state: PhotoState | null,
  ids: readonly string[],
  random: () => number,
): Pick<PhotoState, 'bag' | 'dealt'> {
  const available = new Set(ids)
  const pending = (state?.bag ?? []).filter((id) => available.has(id))
  const own = ids.filter(isOwnId)
  if (own.length === 0) {
    return { bag: pending.length > 0 ? pending : refill(ids, state?.currentId ?? null, random) }
  }
  const dealt = { mixed: own.length < ids.length, own }
  if (pending.length === 0 || (dealt.mixed && state?.dealt?.mixed === false)) {
    return { bag: refill(ids, state?.currentId ?? null, random), dealt }
  }
  const known = new Set([...(state?.dealt?.own ?? []), ...pending, state?.currentId])
  for (const id of own) {
    if (!known.has(id)) pending.splice(Math.floor(random() * (pending.length + 1)), 0, id)
  }
  return { bag: pending, dealt }
}

/**
 * Draw the next photo from the shuffle bag: no repeats until every photo has been shown.
 * Ids no longer in the manifest are skipped. One that is not ready is passed over and keeps its
 * place, so that it has its turn once it is.
 */
export function nextPhoto(
  state: PhotoState | null,
  ids: readonly string[],
  now: number,
  random: () => number = Math.random,
  { isReady = always, standIn = [] }: DrawOptions = {},
): PhotoState {
  const { bag, ...dealt } = deal(state, ids, random)
  const next = bag.find(isReady)
  if (next === undefined) {
    const last = state?.currentId ?? null
    const ready = ids.filter(isReady)
    const from = [ready.filter((id) => id !== last), ready, standIn].find(
      ({ length }) => length > 0,
    )
    return { ...dealt, bag, currentId: from ? shuffle(from, random)[0]! : null, shownAt: now }
  }
  const rest = bag.filter((id) => id !== next)

  return {
    ...dealt,
    bag: rest.length > 0 ? rest : refill(ids, next, random),
    currentId: next,
    shownAt: now,
  }
}

/** Whether the photo showing may stay: it is of these, or stands in while none of them is ready. */
const isOfPool = (
  id: string,
  ids: readonly string[],
  { isReady = always, standIn = [] }: DrawOptions,
) => (ids.includes(id) && isReady(id)) || (standIn.includes(id) && !ids.some(isReady))

/** The state as it is, its bag dealt if it has none of these photos to come. */
const staying = (state: PhotoState, ids: readonly string[], random: () => number): PhotoState =>
  ids.some(isOwnId) && !state.bag.some((id) => ids.includes(id))
    ? { ...state, ...deal(state, ids, random) }
    : state

/**
 * The photo to show when a new tab opens. Keeps the current photo unless the frequency says
 * to move on or it has left the manifest.
 */
export function photoForVisit(
  frequency: Pace,
  state: PhotoState | null,
  ids: readonly string[],
  now: number,
  random: () => number = Math.random,
  options: DrawOptions = {},
): PhotoState {
  if (
    state?.currentId != null &&
    isOfPool(state.currentId, ids, options) &&
    !shouldAdvance(frequency, state, now)
  ) {
    return staying(state, ids, random)
  }
  return nextPhoto(state, ids, now, random, options)
}

/**
 * Show a photo picked by hand. It leaves the bag, so it isn't drawn again straight after.
 * Ids not in the manifest are ignored.
 */
export function choosePhoto(
  state: PhotoState | null,
  id: string,
  ids: readonly string[],
  now: number,
  random: () => number = Math.random,
): PhotoState | null {
  const available = new Set(ids)
  if (!available.has(id)) return state
  const bag = (state?.bag ?? []).filter((queued) => queued !== id && available.has(queued))
  return {
    ...(state?.dealt && { dealt: state.dealt }),
    bag: bag.length > 0 ? bag : refill(ids, id, random),
    currentId: id,
    shownAt: now,
  }
}

export type PhotoIds = DrawOptions & {
  /** Every photo in the manifest, and every own photo. */
  all: readonly string[]
  /** What to draw from when the photo that is held is not to be had; `all` when left out. */
  held?: readonly string[]
  /** The photos being cycled: those with one of the chosen tags, or all of them. */
  pool: readonly string[]
}

/**
 * The photo to show under the photo settings, when a new tab opens (`visit`) or when the
 * settings change in an open one.
 *
 * - Pinned to a photo in the manifest: that photo.
 * - Pinned otherwise (no photo named, or it has left or is not ready): the photo already showing.
 * - Cycling, on a visit: whatever the frequency says, drawn from the pool.
 * - Cycling, on a change: the photo showing, unless the pool no longer has it.
 */
export function photoForSettings(
  photos: PhotoSettings,
  state: PhotoState | null,
  ids: PhotoIds,
  now: number,
  visit: boolean,
  random: () => number = Math.random,
): PhotoState {
  if (photos.mode === 'pinned') {
    const { pinnedId } = photos
    const { isReady = always } = ids
    if (pinnedId !== null && ids.all.includes(pinnedId) && isReady(pinnedId)) {
      if (state?.currentId === pinnedId) return state
      return choosePhoto(state, pinnedId, ids.all, now, random) ?? nextPhoto(state, ids.all, now)
    }
    if (state?.currentId != null && ids.all.includes(state.currentId) && isReady(state.currentId)) {
      return state
    }
    return nextPhoto(state, ids.held ?? ids.all, now, random, ids)
  }
  if (
    state?.pickedByUser &&
    state.currentId !== null &&
    ids.all.includes(state.currentId) &&
    (ids.isReady ?? always)(state.currentId) &&
    (!visit || !shouldAdvance(photos.frequency, state, now))
  ) {
    return state
  }
  if (visit) return photoForVisit(photos.frequency, state, ids.pool, now, random, ids)
  const current = state?.currentId
  return state && current != null && isOfPool(current, ids.pool, ids)
    ? staying(state, ids.pool, random)
    : nextPhoto(state, ids.pool, now, random, ids)
}
