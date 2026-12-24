import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'

import { photoChoice } from '@/backdrop/photoChoice'
import { useBackground } from '@/backdrop/useBackground'
import { useFavourites } from '@/backdrop/useFavourites'
import { useBilling } from '@/billing'

import { getManifest } from './manifest'
import { useOwnPhotos } from './own'
import { isOwnId } from './own/id'
import type { OwnPhoto } from './own/storage'
import { toPhoto } from './own/toPhoto'
import { useOpenPhotos } from './own/useOpenPhotos'
import { type PhotoPool, poolFor } from './pool'
import {
  choosePhoto,
  msUntilAdvance,
  nextPhoto,
  type Pace,
  paceOf,
  photoForSettings,
  type PhotoIds,
  type PhotoSettings,
  type PhotoState,
  shouldAdvance,
} from './rotation'
import type { Manifest, Photo, ShownPhoto } from './schema'
import { photoState } from './storage'

/**
 * `every-visit` is the only pace where each tab gets its own photo. Every other one shows one
 * photo at a time, so open tabs follow the shared state instead of drifting apart.
 */
const sharesPhoto = (pace: Pace) => pace !== 'every-visit'

const NO_PHOTOS: Photo[] = []
const NO_FILES: ReadonlySet<string> = new Set()

export type PhotoRotation = {
  /** True when Favourites only is on but none of those photos are in the manifest. */
  favouritesGone: boolean
  /** Move on to the next photo from the pool. Resolves with its id once it is shared. */
  next: () => Promise<string | null>
  /** The page has moved on from every photo but the one showing. */
  onSettled: () => void
  /** The photo on screen could not be drawn. An own photo makes way for another. */
  onUnreadable: (photo: ShownPhoto) => void
  photo: ShownPhoto | null
  /** Every photo in the manifest; empty until it has loaded. */
  photos: Photo[]
  /** Show a photo picked from the gallery without changing the cycling settings. */
  /** Says whether the photo shows, or will as soon as there are photos. */
  select: (id: string) => Promise<boolean>
  /** The photo that comes next, for preloading. Null while a photo is pinned, or for an own photo. */
  upcoming: Photo | null
  /** Whether a photo that was asked for is on its way here before it can show. */
  waiting: boolean
}

/**
 * Loads the manifest, picks the photo for this visit and, while cycling on an interval, moves
 * on as the tab stays open. Follows the photo settings as they change: pinning a photo shows
 * it, and cycling tags moves off a photo without any of them.
 *
 * Pass null until the stored settings have loaded: deciding against the defaults would move
 * the photo on in every new tab, whatever the settings say.
 *
 * An own photo shows once its file is in this browser, and until then it is passed over: a new tab
 * never waits for one. The one that comes next is fetched while another shows.
 */
export function usePhotoRotation(settings: PhotoSettings | null): PhotoRotation {
  const background = useBackground()
  const favourites = useFavourites()
  const [manifest, setManifest] = useState<Manifest | null>(null)
  const [state, setState] = useState<PhotoState | null>(null)
  const own = useOwnPhotos()
  const { capabilities } = useBilling()
  // The own photos whose file is here.
  const [files, setFiles] = useState(NO_FILES)
  // Counts what may change which photo to fetch: one lost for good, or the network back.
  const [attempt, setAttempt] = useState(0)
  const [waiting, setWaiting] = useState(false)
  const { open, releaseAll, releaseOthers, urlOf } = useOpenPhotos(own.openPhoto)
  const settingsRef = useRef(settings)
  const backgroundRef = useRef(background.value)
  const favouritesRef = useRef(favourites.value)
  const stateRef = useRef(state)
  const visited = useRef(false)
  const unmounted = useRef(false)
  const pendingSelection = useRef<string | null>(null)
  const ownRef = useRef(own)
  const filesRef = useRef(files)
  const manifestRef = useRef(manifest)
  /** The own photos that this tab has given up on, and those it could not open once. */
  const lost = useRef({ gone: new Set<string>(), missed: new Set<string>() })
  const bringing = useRef(new Map<string, Promise<boolean>>())
  /** The order in which photos were asked to show, as an own photo takes a moment. */
  const turns = useRef({ asked: 0, shown: 0 })
  const ownKnown = useRef<{ promise: Promise<void>; resolve: () => void } | null>(null)
  if (!ownKnown.current) {
    let resolve = () => {}
    const promise = new Promise<void>((done) => (resolve = done))
    ownKnown.current = { promise, resolve }
  }

  settingsRef.current = settings
  backgroundRef.current = background.value
  favouritesRef.current = favourites.value
  stateRef.current = state
  ownRef.current = own
  manifestRef.current = manifest

  const pace = settings ? paceOf(settings) : null
  const mode = settings?.mode
  // A string, so the effect below only reruns when the tags themselves change.
  const tagKey = settings?.tags.join(' ') ?? ''
  const pinnedId = settings?.pinnedId ?? null
  const favouritesOnly = background.value.favouritesOnly
  const choice = photoChoice(background.value)
  const hasList = own.photos !== null
  const isOwnKnown = own.signedIn !== null
  const ownKey = own.photos?.map(({ id }) => id).join(' ') ?? ''

  useEffect(() => {
    if (isOwnKnown) ownKnown.current?.resolve()
  }, [isOwnKnown])

  const isReady = useCallback((id: string) => !isOwnId(id) || filesRef.current.has(id), [])

  const updateFiles = useCallback((ids: Iterable<string>) => {
    const { gone } = lost.current
    const next = new Set([...ids].filter((id) => !gone.has(id)))
    const before = filesRef.current
    if (next.size === before.size && [...next].every((id) => before.has(id))) return
    filesRef.current = next
    if (!unmounted.current) setFiles(next)
  }, [])

  /** An own photo that was to show did not. The second time this tab gives it up. */
  const miss = useCallback(
    (id: string | null) => {
      if (id === null) return
      const { gone, missed } = lost.current
      if (missed.has(id)) gone.add(id)
      missed.add(id)
      updateFiles([...filesRef.current].filter((other) => other !== id))
    },
    [updateFiles],
  )

  /** The photos to choose from as things are now. */
  const poolNow = useCallback((manifest: Manifest): PhotoPool => {
    const { ids: favourites } = favouritesRef.current
    return poolFor({
      choice: photoChoice(backgroundRef.current),
      favourites,
      favouritesOnly: backgroundRef.current.favouritesOnly,
      own: ownRef.current.photos?.map(({ id }) => id),
      photos: manifest.photos,
      tags: settingsRef.current?.tags ?? [],
    })
  }, [])

  const idsNow = useCallback(
    (manifest: Manifest): PhotoIds => {
      const { ids: pool, standIn } = poolNow(manifest)
      const lander = manifest.photos.map((photo) => photo.id)
      return {
        all: [...lander, ...(ownRef.current.photos?.map(({ id }) => id) ?? [])],
        held: pool.some(isOwnId) ? pool : lander,
        isReady,
        pool,
        standIn,
      }
    },
    [isReady, poolNow],
  )

  /** Gets an own photo's file into this browser, and says whether it is here. */
  const bring = useCallback(
    (id: string): Promise<boolean> => {
      const underWay = bringing.current.get(id)
      if (underWay) return underWay
      const mine = ownRef.current
        .bringPhoto(id)
        .then((came) => {
          if (came === 'here') updateFiles([...filesRef.current, id])
          if (came === 'gone') {
            lost.current.gone.add(id)
            if (!unmounted.current) setAttempt((count) => count + 1)
          }
          return filesRef.current.has(id)
        })
        .finally(() => bringing.current.delete(id))
      bringing.current.set(id, mine)
      return mine
    },
    [updateFiles],
  )

  /**
   * Shows the photo of this state: at once, or an own photo when it is open. Says no when that
   * could not be opened, and nothing has changed then.
   */
  const show = useCallback(
    async (next: PhotoState): Promise<boolean> => {
      const turn = (turns.current.asked += 1)
      const { currentId } = next
      if (currentId !== null && isOwnId(currentId)) {
        if (!(await open(currentId))) return false
        // The account may have signed out, or the photo gone, meanwhile.
        if (!ownRef.current.photos?.some(({ id }) => id === currentId)) return false
      }
      if (unmounted.current || turn < turns.current.shown) return true
      turns.current.shown = turn
      stateRef.current = next
      setState(next)
      return true
    },
    [open],
  )

  /**
   * Draws until there is a photo that can show. Each own photo that cannot is no longer ready, so
   * the next draw has one fewer.
   */
  const firstToShow = useCallback(
    async (draw: () => PhotoState, canShow: (drawn: PhotoState) => Promise<boolean>) => {
      for (let left = ownRef.current.photos?.length ?? 0; left >= 0; left -= 1) {
        const drawn = draw()
        if (await canShow(drawn)) return drawn
        miss(drawn.currentId)
      }
      return null
    },
    [miss],
  )

  // Runs once, on the first known settings. Keyed on whether they are known rather than on
  // the settings object: App passes a new one on every settings write, and a change landing
  // mid-fetch must not cancel the only first visit this tab gets.
  const settingsKnown = settings !== null && background.loaded && favourites.loaded
  useEffect(() => {
    const first = settingsRef.current
    if (!first || !background.loaded || !favourites.loaded || visited.current) return
    visited.current = true

    void (async () => {
      const { manifest } = await getManifest()
      const stored = await photoState.getValue()
      const mayBeOwn =
        photoChoice(backgroundRef.current) !== 'lander' ||
        [
          stored?.currentId,
          first.pinnedId,
          ...(backgroundRef.current.favouritesOnly ? favouritesRef.current.ids : []),
        ].some((id) => id != null && isOwnId(id))
      if (mayBeOwn) {
        // What this browser has of them, which is as near as the settings are.
        await ownKnown.current?.promise
        updateFiles(await ownRef.current.storedPhotos())
      }
      const drawn = await firstToShow(
        // The latest settings, in case they changed while the manifest loaded.
        () =>
          photoForSettings(
            settingsRef.current ?? first,
            stored,
            idsNow(manifest),
            Date.now(),
            true,
          ),
        async ({ currentId }) =>
          currentId === null || !isOwnId(currentId) || (await open(currentId)),
      )
      let visit = drawn ?? nextPhoto(stored, poolNow(manifest).standIn, Date.now())
      const selection = pendingSelection.current
      if (selection !== null && !isOwnId(selection)) {
        pendingSelection.current = null
        const ids = manifest.photos.map((photo) => photo.id)
        if (ids.includes(selection)) {
          const chosen = choosePhoto(visit, selection, ids, Date.now())
          if (chosen) visit = { ...chosen, pickedByUser: true }
        }
      }
      if (visit !== stored) await photoState.setValue(visit)
      if (unmounted.current) return
      manifestRef.current = manifest
      setManifest(manifest)
      setState(visit)
      if (pendingSelection.current !== null) void selectRef.current(pendingSelection.current)
    })()
  }, [
    background.loaded,
    favourites.loaded,
    firstToShow,
    idsNow,
    open,
    poolNow,
    settingsKnown,
    updateFiles,
  ])

  useEffect(
    () => () => {
      unmounted.current = true
    },
    [],
  )

  // Signed out: the own photos go before the page is painted again.
  useLayoutEffect(() => {
    if (hasList) return
    releaseAll()
    lost.current = { gone: new Set(), missed: new Set() }
    updateFiles(NO_FILES)
  }, [hasList, releaseAll, updateFiles])

  // The settings changed while the tab is open (here, in another tab or on another device), or the
  // own photos there are did, or which of them are here.
  useLayoutEffect(() => {
    const current = settingsRef.current
    const shown = stateRef.current
    if (!manifest || !current || !shown) return
    const next = photoForSettings(current, shown, idsNow(manifest), Date.now(), false)
    if (next === shown) return
    void show(next).then((isShown) => {
      if (isShown) return photoState.setValue(next)
      // Drawn again without it.
      miss(next.currentId)
    })
    // tagKey stands in for current.tags, and ownKey for the own photos: both are read through refs.
  }, [manifest, mode, tagKey, pinnedId, favouritesOnly, choice, ownKey, files, idsNow, miss, show])

  /**
   * Draw the next photo from the pool. `onlyIfDue` is for the timer: another tab may have
   * advanced first, and following it beats taking a second photo out of the bag.
   */
  const advance = useCallback(
    async ({ onlyIfDue = false } = {}): Promise<string | null> => {
      const current = settingsRef.current
      if (!manifest || !current) return null
      const stored = await photoState.getValue()

      if (onlyIfDue && stored && !shouldAdvance(paceOf(current), stored, Date.now())) {
        if (await show(stored)) return stored.currentId
      }

      const draw = () => {
        const ids = idsNow(manifest)
        return nextPhoto(stored, ids.pool, Date.now(), Math.random, ids)
      }
      const isOther = (id: string) => id !== stored?.currentId && isReady(id)
      if (!idsNow(manifest).pool.some(isOther)) {
        // There is nothing here to move on to, so this once it waits.
        const wanted = draw().bag.find((id) => !isReady(id) && !lost.current.gone.has(id))
        if (wanted !== undefined) {
          setWaiting(true)
          await bring(wanted)
          setWaiting(false)
        }
      }
      const advanced = await firstToShow(draw, show)
      if (!advanced) return null
      await photoState.setValue(advanced)
      return advanced.currentId
    },
    [bring, firstToShow, idsNow, isReady, manifest, show],
  )

  /** Counts what the person asks to see, as a file for one may come after they asked for another. */
  const asked = useRef(0)

  const next = useCallback(() => {
    asked.current += 1
    // A photo that was asked for before is waited for no more.
    setWaiting(false)
    return advance()
  }, [advance])

  /** Says whether the photo shows, or will as soon as there are photos. */
  const select = useCallback(
    async (id: string): Promise<boolean> => {
      const mine = (asked.current += 1)
      const manifest = manifestRef.current
      if (!manifest) {
        pendingSelection.current = id
        return true
      }
      pendingSelection.current = null
      if (!isReady(id)) {
        setWaiting(true)
        await bring(id)
        if (mine !== asked.current) return false
        setWaiting(false)
        if (!isReady(id)) return false
      } else setWaiting(false)
      const selected = choosePhoto(stateRef.current, id, idsNow(manifest).all, Date.now())
      if (!selected) return false
      const picked = { ...selected, pickedByUser: true as const }
      if (!(await show(picked))) {
        miss(id)
        return false
      }
      await photoState.setValue(picked)
      return true
    },
    [bring, idsNow, isReady, miss, show],
  )
  const selectRef = useRef(select)
  selectRef.current = select

  const onUnreadable = useCallback(
    ({ id, own }: ShownPhoto) => {
      if (!own || stateRef.current?.currentId !== id) return
      lost.current.gone.add(id)
      void ownRef.current.dropPhoto(id)
      miss(id)
    },
    [miss],
  )

  const onSettled = useCallback(
    () => releaseOthers(stateRef.current?.currentId ?? null),
    [releaseOthers],
  )

  // Follow the shared photo: another tab's timer, or its next-photo button.
  useEffect(() => {
    if (!settingsKnown || pace === null || !sharesPhoto(pace)) return
    let active = true
    void photoState.getValue().then((stored) => {
      if (active && stored) void show(stored)
    })
    const unwatch = photoState.watch((stored) => {
      if (stored) void show(stored)
    })
    return () => {
      active = false
      unwatch()
    }
  }, [pace, settingsKnown, show])

  useEffect(() => {
    if (!settingsKnown || !manifest || !state || pace === null) return
    const delay = msUntilAdvance(pace, state, Date.now())
    if (delay === null) return
    const timer = setTimeout(() => {
      void advance({ onlyIfDue: true })
    }, delay)
    return () => clearTimeout(timer)
  }, [manifest, pace, settingsKnown, state, advance])

  // The one to fetch now: the photo that is held, or else the one that comes next.
  const currentId = state?.currentId ?? null
  const isListed = (id: string | null) =>
    id !== null && own.photos?.some((photo) => photo.id === id) === true
  const heldId = mode === 'pinned' && isListed(pinnedId) ? pinnedId : null
  const poolIds = useMemo(
    () => new Set(manifest ? poolNow(manifest).ids : []),
    // What `poolNow` reads through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [manifest, poolNow, choice, favourites.value.ids, favouritesOnly, ownKey, tagKey],
  )
  // The bag can still hold photos from before the tags changed; the next draw skips them.
  const nextId =
    (mode !== 'pinned' && state?.bag.find((id) => poolIds.has(id) && !lost.current.gone.has(id))) ||
    null
  const wantedId = heldId ?? nextId
  const missingId = wantedId !== null && isOwnId(wantedId) && !files.has(wantedId) ? wantedId : null
  useEffect(() => {
    if (manifest && missingId !== null && !lost.current.gone.has(missingId)) void bring(missingId)
    // `state` too: at each photo that shows it is tried again.
  }, [attempt, bring, manifest, missingId, state])
  useEffect(() => {
    const retry = () => setAttempt((count) => count + 1)
    window.addEventListener('online', retry)
    return () => window.removeEventListener('online', retry)
  }, [])

  // What is here, and what may stay.
  const hasOwn = ownKey !== ''
  useEffect(() => {
    if (!manifest || !hasOwn) return
    const own = (id: string | null) => (id !== null && isOwnId(id) ? id : undefined)
    let isOver = false
    void ownRef.current
      .keepPhotos({ held: own(heldId), next: own(nextId), showing: own(currentId) })
      .then((ids) => {
        if (!isOver && ownRef.current.photos) updateFiles(ids)
      })
    return () => {
      isOver = true
    }
  }, [currentId, hasOwn, heldId, manifest, nextId, updateFiles])

  // The list is read by a new tab only for someone who has own photos, or may have some to find out.
  const mayHaveSome =
    capabilities === null || capabilities.canUpload || (capabilities.lapsed && !hasList)
  const namesOwn =
    choice !== 'lander' ||
    (mode === 'pinned' && pinnedId !== null && isOwnId(pinnedId)) ||
    (favouritesOnly && favourites.value.ids.some(isOwnId))
  const readsList =
    manifest !== null && own.signedIn === true && (hasOwn || (namesOwn && mayHaveSome))
  useEffect(() => {
    if (readsList) void ownRef.current.refreshIfOld()
    // `attempt` too: a list that could not be had offline is asked for again once online.
  }, [attempt, hasList, readsList])

  const lastOwn = useRef<OwnPhoto | null>(null)
  const listed = currentId === null ? undefined : own.photos?.find(({ id }) => id === currentId)
  if (listed) lastOwn.current = listed
  // A photo that was deleted stays until the next one shows; a sign-out takes it at once.
  const shownOwn = hasList && lastOwn.current?.id === currentId ? lastOwn.current : null
  const url = shownOwn ? urlOf(shownOwn.id) : undefined
  const { height, id: ownId, width } = shownOwn ?? {}
  const { x, y } = shownOwn?.focus ?? {}
  const ownPhoto = useMemo(
    () => (shownOwn && url !== undefined ? toPhoto(shownOwn, url) : null),
    // The list is another one at each change of it, and the photo most often the same.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [height, ownId, url, width, x, y],
  )

  return useMemo(() => {
    const find = (id: string | null) => manifest?.photos.find((photo) => photo.id === id) ?? null
    const photo = manifest && ownPhoto ? ownPhoto : find(currentId)
    const upcoming = find(nextId)
    return {
      favouritesGone: manifest ? poolNow(manifest).favouritesGone : false,
      next,
      onSettled,
      onUnreadable,
      photo,
      photos: manifest?.photos ?? NO_PHOTOS,
      select,
      upcoming: upcoming === photo ? null : upcoming,
      waiting,
    }
    // poolIds stands in for what `poolNow` reads through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    currentId,
    manifest,
    next,
    nextId,
    onSettled,
    onUnreadable,
    ownPhoto,
    poolIds,
    poolNow,
    select,
    waiting,
  ])
}
