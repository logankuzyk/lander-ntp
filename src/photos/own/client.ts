import type { AccountClient, Session } from '@/account/account'
import { sameSession } from '@/account/session'
import { PAID, PHOTO_MAX_BYTES } from '@/billing/shared/plans'
import { isRecord } from '@/billing/storage'
import { exclusively, type ItemStorage } from '@/storage/guard'

import { MAX_AGE_MS } from '../manifest'
import { type PhotoCache, thumbnailCache, wholePhotoCache } from './cache'
import type { BroughtPhoto } from './context'
import {
  createOwnPhotosStorage,
  type KeptPhotos,
  type OwnPhoto,
  parsePhoto,
  parsePhotoList,
} from './storage'

/** What the server refuses an upload with, and what this page calls it. */
const REFUSALS = {
  blocked: 'blocked',
  broken: 'broken',
  busy: 'busy',
  heic: 'heic',
  not_paid: 'not-paid',
  photos_unavailable: 'unavailable',
  rate_limited: 'too-many-tries',
  storage_full: 'storage-full',
  too_heavy: 'too-heavy',
  too_large: 'too-large',
  too_many_photos: 'too-many-photos',
  too_many_pixels: 'too-many-pixels',
  unsupported_format: 'unsupported-format',
} as const

/** Why a photo was not added. */
export type UploadError = 'network' | (typeof REFUSALS)[keyof typeof REFUSALS]

export type FailedUpload = { id: number; name: string; reason: UploadError }

export type OwnPhotosState = {
  /** How many of the photos picked last were added. */
  added: number
  /** The photo whose deletion can be undone in this tab. `identity` tells one from the next. */
  deleted: { id: string; identity: string } | null
  /** The last deletion did not go through, and the photo is back. */
  deleteFailed: boolean
  failed: readonly FailedUpload[]
  /** The oldest first, or null while they are not known. */
  photos: readonly OwnPhoto[] | null
  /** Null until what this browser has is known. A device that waits for a place is not signed in. */
  signedIn: boolean | null
  /** The list is not known, and the last try to get it failed. */
  unread: boolean
  uploading: { name: string; number: number; total: number } | null
}

export const unknownOwnPhotos: OwnPhotosState = {
  added: 0,
  deleted: null,
  deleteFailed: false,
  failed: [],
  photos: null,
  signedIn: null,
  unread: false,
  uploading: null,
}

/** The photos picked while others were still on their way are of one batch. */
type Batch = { abort: AbortController; added: number; files: File[]; number: number }

/** The waits before an upload is tried again. */
const RETRY_MS = [3_000, 6_000, 12_000]
/** How many of the photos shown last keep their whole file here. */
const RECENT_PHOTOS = 30
/** A whole photo that takes longer is as good as none. */
const PHOTO_TIMEOUT_MS = 20_000
/** How often a tab says that it still offers an Undo, which lasts for as long as someone is at it. */
const UNDO_HELD_MS = 20_000
/** The tab that offered an Undo and has said nothing for so long is gone. A hidden one says it each minute. */
const LEFT_BEHIND_MS = 150_000
/** How often a list is read again when it was changed here meanwhile. */
const READS = 3

type OwnPhotosClientOptions = {
  account: AccountClient
  /** Runs one upload at a time over all tabs, as the server takes one from an account. */
  lock?: <T>(run: () => Promise<T>) => Promise<T>
  /** Called when an upload has given the account its first photo. */
  onFirstPhoto?: () => Promise<void>
  retryMs?: readonly number[]
  storage?: ItemStorage
  thumbnails?: PhotoCache
  wholePhotos?: PhotoCache
}

/** Internal controller of own photos. Pages use `useOwnPhotos`. */
export class OwnPhotosClient {
  get state() {
    return this.#state
  }
  #account
  #added = 0
  #batch: Batch | undefined
  #count = 0
  #deleted: OwnPhotosState['deleted'] = null
  #deleteFailed = false
  #failed: readonly FailedUpload[] = []
  /** By photo, the points on their way to the server: how many, and the last one it had. */
  #focusing = new Map<string, { saved: OwnPhoto['focus']; turn: number }>()
  #focusTail: Promise<unknown> = Promise.resolve()
  #holding: ReturnType<typeof setInterval> | undefined
  #kept: KeptPhotos | null = null
  #listeners = new Set<() => void>()
  #lock
  #looked = false
  /** Whole photos that Cache Storage would not keep, for this tab. */
  #loose = new Map<string, Blob>()
  #onFirstPhoto
  #refreshing: Promise<boolean> | undefined
  #retryMs
  #session: Session | null = null
  #state = unknownOwnPhotos
  #store
  #thumbnails
  #turn = 0
  /** Files on their way, which may be asked for in two places at once. */
  #underWay = new Map<string, Promise<'gone' | 'offline' | Blob>>()
  #unread = false
  #watching = new Set<symbol>()
  #wholePhotos

  constructor({
    account,
    lock = (run) => exclusively('own-photo-upload', run),
    onFirstPhoto = async () => {},
    retryMs = RETRY_MS,
    storage,
    thumbnails = thumbnailCache,
    wholePhotos = wholePhotoCache,
  }: OwnPhotosClientOptions) {
    this.#account = account
    this.#lock = lock
    this.#onFirstPhoto = onFirstPhoto
    this.#retryMs = retryMs
    this.#store = createOwnPhotosStorage(storage)
    this.#thumbnails = thumbnails
    this.#wholePhotos = wholePhotos
  }

  /** Uploads these after any still on their way. It goes on when the settings close. */
  add = (files: readonly File[]) => {
    if (files.length === 0) return
    if (this.#batch) {
      this.#batch.files.push(...files)
      this.#publish()
      return
    }
    this.#added = 0
    this.#batch = { abort: new AbortController(), added: 0, files: [...files], number: 0 }
    this.#publish()
    void this.#run(this.#batch)
  }

  /** Gets a whole photo into this browser, if it is not here yet. */
  bringPhoto = async (id: string): Promise<BroughtPhoto> => {
    const session = await this.#account.session()
    if (!session) return 'offline'
    if (this.#loose.has(id)) return 'here'
    const timeout = new AbortController()
    const timer = setTimeout(() => timeout.abort(), PHOTO_TIMEOUT_MS)
    try {
      const path = `/v1/photos/${encodeURIComponent(id)}`
      const file = await this.#file(this.#wholePhotos, id, path, timeout.signal)
      if (typeof file === 'string') return file
      const isKept = (await this.#wholePhotos.get(id)) !== undefined
      if (!(await this.#isStill(session))) return 'offline'
      if (!isKept) this.#loose.set(id, file)
      return 'here'
    } finally {
      clearTimeout(timer)
    }
  }

  clearFailed = () => {
    this.#failed = []
    this.#publish()
  }

  /** Forgets the file of a whole photo that cannot be drawn. */
  dropPhoto = async (id: string): Promise<void> => {
    this.#loose.delete(id)
    await this.#wholePhotos.remove(id)
  }

  /** The Undo has passed: the server deletes the photo now. */
  endUndo = async (): Promise<void> => {
    const id = this.#deleted?.id
    if (id === undefined) return
    this.#deleted = null
    this.#publish()
    const session = await this.#account.session()
    if (session) await this.#finish(session, id)
  }

  /**
   * Keeps the whole photos the page has use for and drops all others: the one showing, the next, the
   * one kept on screen, and those shown most recently. Gives the ids of those that are here.
   */
  keepPhotos = async ({
    held,
    next,
    showing,
  }: Partial<Record<'held' | 'next' | 'showing', string>>): Promise<string[]> => {
    const session = await this.#account.session()
    if (!session) return []
    let shown: readonly string[] = []
    await this.#store.change(this.#account, session, (kept) => {
      shown = kept?.shown ?? []
      if (!kept || showing === undefined || shown[0] === showing) return null
      shown = [showing, ...shown.filter((id) => id !== showing)].slice(0, RECENT_PHOTOS)
      return { ...kept, shown: [...shown] }
    })
    const wanted = [held, next, showing, ...shown].filter((id) => id !== undefined)
    for (const id of this.#loose.keys()) {
      if (id !== held && id !== next && id !== showing) this.#loose.delete(id)
    }
    await this.#wholePhotos.keepOnly(wanted)
    return this.storedPhotos()
  }

  /** The whole photo, if it is in this browser. */
  photo = async (id: string): Promise<Blob | null> => {
    const session = await this.#account.session()
    if (!session) return null
    const file = this.#loose.get(id) ?? (await this.#wholePhotos.get(id))
    return file && (await this.#isStill(session)) ? file : null
  }

  /** Says whether the list is up to date. What cannot be had or read changes nothing. */
  refresh = (): Promise<boolean> => {
    if (!this.#refreshing) {
      const mine = this.#refresh().finally(() => {
        if (this.#refreshing === mine) this.#refreshing = undefined
      })
      this.#refreshing = mine
    }
    return this.#refreshing
  }

  /** For a new tab: reads the list as seldom as the page reads that of Lander's photos. */
  refreshIfOld = async (): Promise<void> => {
    const session = await this.#account.session()
    const readAt = session && (await this.#store.read(session.email))?.readAt
    if (!readAt || Date.now() - readAt >= MAX_AGE_MS) await this.refresh()
  }

  /** Takes a photo away, and offers its Undo in place of the last one's. */
  remove = async (id: string): Promise<void> => {
    this.#deleteFailed = false
    void this.endUndo()
    const session = await this.#account.session()
    if (!session) return
    const isGone = await this.#store.change(
      this.#account,
      session,
      (kept) =>
        kept && {
          ...kept,
          removing: [...without(kept, id)!.removing, { at: Date.now(), id }],
        },
    )
    if (isGone) {
      this.#deleted = { id, identity: `own photo ${(this.#count += 1)}` }
      clearInterval(this.#holding)
      this.#holding = setInterval(() => void this.#hold(session, id), UNDO_HELD_MS)
    }
    await this.#look()
  }

  /**
   * Moves the point to keep in view, here at once and then for every device. Says whether it was
   * saved: when it was not, the photo is back at the last point that was.
   */
  setFocus = async (id: string, focus: OwnPhoto['focus']): Promise<boolean> => {
    const session = await this.#account.session()
    const photo = session && (await this.#photoOf(session, id))
    if (!photo) return false
    const before = this.#focusing.get(id)
    const mine = { saved: before?.saved ?? photo.focus, turn: (before?.turn ?? 0) + 1 }
    this.#focusing.set(id, mine)
    await this.#storeFocus(session, id, focus)
    const sent = this.#focusTail.then(async () => {
      // A later one is on its way, and says how it went.
      if (this.#focusing.get(id)?.turn !== mine.turn) return true
      const isSaved = await this.#sendFocus(session, id, focus)
      const latest = this.#focusing.get(id)
      if (latest && latest.turn !== mine.turn) {
        if (isSaved) latest.saved = focus
        return true
      }
      this.#focusing.delete(id)
      // Once saved it is stored again, as a list that was read meanwhile has the point from before.
      await this.#storeFocus(session, id, isSaved ? focus : mine.saved)
      return isSaved
    })
    this.#focusTail = sent.catch(() => {})
    return sent
  }

  start = () => {
    document.addEventListener('visibilitychange', this.#visibility)
    const stops = [
      this.#account.watchSession(() => void this.#look()),
      this.#store.watch(() => void this.#look()),
    ]
    void this.#look()
    return () => {
      stops.forEach((stop) => stop())
      document.removeEventListener('visibilitychange', this.#visibility)
      this.#turn += 1
      this.#looked = false
      this.#session = null
      this.#kept = null
      this.#forget()
      this.#publish()
    }
  }

  /** The ids of the whole photos in this browser. */
  storedPhotos = async (): Promise<string[]> =>
    (await this.#account.session())
      ? [...new Set([...(await this.#wholePhotos.ids()), ...this.#loose.keys()])]
      : []

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  /** The photo's thumbnail, from this browser if it is here, or null when it cannot be had. */
  thumbnail = async (id: string): Promise<Blob | null> => {
    const path = `/v1/photos/${encodeURIComponent(id)}/thumbnail`
    const file = await this.#file(this.#thumbnails, id, path)
    return typeof file === 'string' ? null : file
  }

  undoDelete = async (): Promise<void> => {
    const id = this.#deleted?.id
    if (id === undefined) return
    this.#deleted = null
    const session = await this.#account.session()
    if (session) await this.#store.change(this.#account, session, (kept) => without(kept, id))
    await this.#look()
  }

  /** Keeps the list up to date for as long as something shows it: call what it returns at the end. */
  watch = () => {
    const id = Symbol()
    this.#watching.add(id)
    void this.refresh()
    return () => {
      this.#watching.delete(id)
    }
  }

  /** Says whether the photo is gone from the account, and from here too then. */
  async #delete(session: Session, id: string): Promise<boolean> {
    try {
      const path = `/v1/photos/${encodeURIComponent(id)}`
      const response = await this.#account.send(session.token, path, { method: 'DELETE' })
      // Another device may have been first.
      if (!response.ok && response.status !== 404) return false
    } catch {
      return false
    }
    await this.#store.change(this.#account, session, (kept) => {
      const rest = without(kept, id)
      return (
        rest && {
          ...rest,
          etag: null,
          photos: rest.photos.filter((photo) => photo.id !== id),
          rev: rest.rev + 1,
        }
      )
    })
    await Promise.all([this.#thumbnails.remove(id), this.dropPhoto(id)])
    return true
  }

  /** Deletes what a tab was closed on before its Undo had passed. */
  #endLeftBehind(session: Session) {
    for (const { at, id } of this.#kept?.removing ?? []) {
      if (id === this.#deleted?.id || Date.now() - at < LEFT_BEHIND_MS) continue
      void this.#delete(session, id)
    }
  }

  async #fetchFile(
    cache: PhotoCache,
    id: string,
    path: string,
    session: Session,
    signal?: AbortSignal,
  ): Promise<'gone' | 'offline' | Blob> {
    let file: Blob
    try {
      const response = await this.#account.send(session.token, path, { signal })
      if (response.status === 404) return 'gone'
      if (!response.ok) return 'offline'
      if (!response.headers.get('content-type')?.startsWith('image/')) return 'gone'
      file = await response.blob()
    } catch {
      return 'offline'
    }
    if (!(await this.#isStill(session))) return 'offline'
    await cache.keep(id, file)
    if (await this.#isStill(session)) return file
    await cache.remove(id)
    return 'offline'
  }

  /** A picture of a photo from its cache, or else from the server and then kept there. */
  async #file(
    cache: PhotoCache,
    id: string,
    path: string,
    signal?: AbortSignal,
  ): Promise<'gone' | 'offline' | Blob> {
    const session = await this.#account.session()
    if (!session) return 'offline'
    const kept = await cache.get(id)
    if (kept) return (await this.#isStill(session)) ? kept : 'offline'
    const key = `${session.token} ${path}`
    const mine =
      this.#underWay.get(key) ??
      this.#fetchFile(cache, id, path, session, signal).finally(() => this.#underWay.delete(key))
    this.#underWay.set(key, mine)
    return mine
  }

  /** Deletes a photo whose Undo is over. One that the server still has is shown again, and why. */
  async #finish(session: Session, id: string): Promise<void> {
    if (await this.#delete(session, id)) return
    const isBack = await this.#store.change(this.#account, session, (kept) => without(kept, id))
    if (isBack) this.#deleteFailed = true
    await this.#look()
  }

  /** What was of the account that is no longer signed in. An upload on its way ends. */
  #forget() {
    this.#batch?.abort.abort()
    clearInterval(this.#holding)
    this.#batch = undefined
    this.#refreshing = undefined
    this.#added = 0
    this.#deleted = null
    this.#deleteFailed = false
    this.#failed = []
    this.#focusing.clear()
    this.#loose.clear()
    this.#unread = false
  }

  /** Says to the other tabs that the Undo is still offered here. */
  async #hold(session: Session, id: string): Promise<void> {
    if (this.#deleted?.id !== id) return clearInterval(this.#holding)
    await this.#store.change(this.#account, session, (kept) => {
      if (this.#deleted?.id !== id || !kept?.removing.some((one) => one.id === id)) return null
      return {
        ...kept,
        removing: kept.removing.map((one) => (one.id === id ? { at: Date.now(), id } : one)),
      }
    })
  }

  async #isStill(session: Session) {
    return sameSession(await this.#account.session(), session)
  }

  async #look() {
    const turn = ++this.#turn
    const session = await this.#account.session()
    const kept = session ? await this.#store.read(session.email) : null
    if (turn !== this.#turn) return
    const before = this.#session
    const hasChanged = session ? !sameSession(before, session) : before !== null
    if (hasChanged && before) this.#forget()
    this.#session = session
    this.#looked = true
    this.#kept = kept
    // Another tab has deleted it, or has it back.
    if (this.#deleted && !kept?.removing.some(({ id }) => id === this.#deleted?.id))
      this.#deleted = null
    this.#publish()
    if (hasChanged && session) {
      this.#endLeftBehind(session)
      if (this.#watching.size > 0) void this.refresh()
    }
  }

  async #photoOf(session: Session, id: string): Promise<OwnPhoto | undefined> {
    const kept = await this.#store.read(session.email)
    return kept?.photos.find((photo) => photo.id === id)
  }

  #publish() {
    const { added, files, number } = this.#batch ?? { added: this.#added, files: [], number: 0 }
    const removing = new Set(this.#kept?.removing.map(({ id }) => id))
    // The first is named while the list is still read for it.
    const name = files[Math.max(number, 1) - 1]?.name
    this.#state = {
      added,
      deleted: this.#deleted,
      deleteFailed: this.#deleteFailed,
      failed: this.#failed,
      photos: this.#kept?.photos.filter(({ id }) => !removing.has(id)) ?? null,
      signedIn: this.#looked ? this.#session !== null : null,
      unread: this.#unread && !this.#kept,
      uploading:
        name === undefined ? null : { name, number: Math.max(number, 1), total: files.length },
    }
    this.#listeners.forEach((listener) => listener())
  }

  /** As the server has it from now on, and not from a read that was on its way. */
  async #readAgain(): Promise<boolean> {
    await this.#refreshing
    return this.refresh()
  }

  async #refresh(): Promise<boolean> {
    const session = await this.#account.session()
    if (!session) return false
    const isRead = await this.#refreshAs(session).catch(() => false)
    if (!(await this.#isStill(session))) return false
    this.#unread = !isRead
    await this.#look()
    return isRead
  }

  async #refreshAs(session: Session): Promise<boolean> {
    for (let read = 0; read < READS; read += 1) {
      const before = await this.#store.read(session.email)
      const headers: HeadersInit = before?.etag ? { 'if-none-match': before.etag } : {}
      const response = await this.#account.send(session.token, '/v1/photos', { headers })
      if (response.status === 304) {
        await this.#store.change(
          this.#account,
          session,
          (kept) => kept && { ...kept, readAt: Date.now() },
        )
        return true
      }
      if (response.status === 403) await this.#refuseDevice(response)
      // A server from before there were own photos.
      const photos =
        response.status === 404
          ? []
          : response.ok
            ? parsePhotoList(await response.json().catch(() => null))
            : null
      if (!photos) return false
      // A proxy that compresses the answer marks the tag as weak, and the server knows only its own.
      const etag = response.ok ? (response.headers.get('etag')?.replace(/^W\//, '') ?? null) : null
      const isKept = await this.#store.change(this.#account, session, (kept) => {
        if ((kept?.rev ?? 0) !== (before?.rev ?? 0)) return null
        const ids = new Set(photos.map(({ id }) => id))
        const isSame = JSON.stringify(kept?.photos) === JSON.stringify(photos)
        return {
          email: session.email,
          etag,
          photos,
          readAt: Date.now(),
          removing: kept?.removing.filter(({ id }) => ids.has(id)) ?? [],
          // So that an older answer, on its way to another tab, is not taken for this list's next.
          rev: (kept?.rev ?? 0) + (isSame ? 0 : 1),
          shown: kept?.shown?.filter((id) => ids.has(id)) ?? [],
        }
      })
      if (isKept) {
        const ids = photos.map(({ id }) => id)
        await Promise.all([this.#thumbnails.keepOnly(ids), this.#wholePhotos.keepOnly(ids)])
        return true
      }
      if (!(await this.#isStill(session))) return false
    }
    return false
  }

  /** The device has to wait for a place, which the account finds out and clears all for. */
  async #refuseDevice(response: Response) {
    const value: unknown = await response.json().catch(() => null)
    if (isRecord(value) && value.error === 'device_limit') await this.#account.refresh()
  }

  async #run(batch: Batch) {
    const isCurrent = () => this.#batch === batch
    const session = await this.#account.session()
    // For the count, and to know an upload whose answer is lost.
    if (session) await this.refresh()
    while (session && isCurrent() && batch.number < batch.files.length) {
      const file = batch.files[batch.number]!
      batch.number += 1
      this.#publish()
      const reason = await this.#lock(async () => {
        const count = async () => (await this.#store.read(session.email))?.photos.length ?? 0
        const before = await count()
        const refused = await this.#upload(session, file, batch.abort.signal)
        if (!refused && before === 0 && (await count()) === 1)
          await this.#onFirstPhoto().catch(() => {})
        return refused
      }).catch(() => 'unavailable' as const)
      if (!isCurrent()) return
      if (!(await this.#isStill(session))) break
      if (reason) {
        this.#failed = [...this.#failed, { id: (this.#count += 1), name: file.name, reason }]
      } else batch.added += 1
    }
    if (!isCurrent()) return
    this.#added = batch.added
    this.#batch = undefined
    this.#publish()
  }

  async #sendFocus(session: Session, id: string, { x, y }: OwnPhoto['focus']): Promise<boolean> {
    try {
      const path = `/v1/photos/${encodeURIComponent(id)}/focus`
      const response = await this.#account.send(session.token, path, {
        body: JSON.stringify({ x, y }),
        method: 'PUT',
      })
      if (response.status === 404) void this.refresh()
      return response.ok
    } catch {
      return false
    }
  }

  async #storeFocus(session: Session, id: string, focus: OwnPhoto['focus']) {
    await this.#store.change(
      this.#account,
      session,
      (kept) =>
        kept && {
          ...kept,
          etag: null,
          photos: kept.photos.map((photo) => (photo.id === id ? { ...photo, focus } : photo)),
          rev: kept.rev + 1,
        },
    )
    await this.#look()
  }

  /** Why the photo was not added, or null once it was. Nobody hears of it after an abort. */
  async #upload(session: Session, file: File, signal: AbortSignal): Promise<UploadError | null> {
    if (file.size > PHOTO_MAX_BYTES) return 'too-large'
    let kept = await this.#store.read(session.email)
    if (kept && kept.photos.length >= PAID.photos && kept.removing.length > 0) {
      // Photos on their way out still take up places on the server.
      this.#deleted = null
      for (const { id } of kept.removing) await this.#finish(session, id)
      kept = await this.#store.read(session.email)
    }
    if (kept && kept.photos.length >= PAID.photos) return 'too-many-photos'
    /** Its name at the server, as another device may add a photo at the same time. */
    const upload = crypto.randomUUID()
    /** Whether the photo is there after all, by a list from now on, or null when nobody can say. */
    const hasArrived = async () => {
      if (!(await this.#readAgain())) return null
      const { photos } = (await this.#store.read(session.email)) ?? { photos: [] }
      return photos.some((photo) => photo.upload === upload)
    }

    let reason: UploadError = 'network'
    let isLost = false
    for (const wait of [0, ...this.#retryMs]) {
      if (wait > 0) await pause(wait, signal)
      if (signal.aborted) return reason
      if (isLost) {
        const isThere = await hasArrived()
        if (isThere) return null
        // Sent again without knowing, it could be there twice.
        if (isThere === null) return 'network'
      }
      const sent = await this.#uploadOnce(session, file, upload, signal)
      if (signal.aborted) return reason
      if (sent === null) return null
      if (sent === 'lost') {
        isLost = true
        reason = 'network'
        continue
      }
      reason = sent
      if (reason !== 'busy') return reason
    }
    return isLost && (await hasArrived()) ? null : reason
  }

  async #uploadOnce(
    session: Session,
    file: File,
    upload: string,
    signal: AbortSignal,
  ): Promise<'lost' | UploadError | null> {
    let response: Response
    let value: unknown
    try {
      response = await this.#account.send(session.token, `/v1/photos?upload=${upload}`, {
        body: file,
        // The server goes by the bytes.
        headers: { 'content-type': 'application/octet-stream' },
        method: 'PUT',
        signal,
      })
      value = await response.json().catch(() => null)
    } catch {
      return 'lost'
    }
    if (response.ok) {
      const photo = parsePhoto(value)
      const isKept =
        photo &&
        (await this.#store.change(
          this.#account,
          session,
          (kept) =>
            kept && {
              ...kept,
              etag: null,
              photos: [...kept.photos.filter(({ id }) => id !== photo.id), photo],
              rev: kept.rev + 1,
            },
        ))
      if (isKept) await this.#look()
      else if (await this.#isStill(session)) await this.#readAgain()
      return null
    }
    // What stands before the server gave up waiting for it, and it may still have the photo.
    // Cloudflare's own are 520 and up, 524 for one that took too long.
    if ([502, 504].includes(response.status) || response.status >= 520) return 'lost'
    const error = isRecord(value) ? value.error : undefined
    if (error === 'device_limit') await this.#account.refresh()
    return typeof error === 'string' && Object.hasOwn(REFUSALS, error)
      ? REFUSALS[error as keyof typeof REFUSALS]
      : 'unavailable'
  }

  #visibility = () => {
    if (document.visibilityState === 'visible' && this.#watching.size > 0) void this.refresh()
  }
}

/** The list with a photo no longer on its way out. */
const without = (kept: KeptPhotos | null, id: string): KeptPhotos | null =>
  kept && { ...kept, removing: kept.removing.filter((photo) => photo.id !== id) }

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => {
      clearTimeout(timer)
      resolve()
    })
  })
