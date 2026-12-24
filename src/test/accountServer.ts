import * as v from 'valibot'

import { capabilities } from '@/billing/shared/capabilities'
import { type Entitlement, NO_ENTITLEMENT } from '@/billing/shared/entitlement'
import { PAID, PHOTO_MAX_BYTES } from '@/billing/shared/plans'
import type { ListedConnection } from '@/google/storage'
import type { OwnPhoto } from '@/photos/own/storage'
import { contentHash } from '@/sync/edits'
import {
  content,
  hasNewerVersion,
  iconIdOf,
  isIconNamed,
  itemBytes,
  syncedIcon,
  type SyncedItemKey,
  syncedShapes,
} from '@/sync/shapes'

type StoredItem = { v: number; value: unknown }

type SentValue = {
  dryRun?: boolean
  edit?: { base?: number; id: string; replaced?: string[] }
  over?: string
  value: unknown
}

/** What an item remembers. `arrivals` has the revision at which a content last came as one. */
type Memory = {
  arrivals: Map<string, number>
  contents: Set<string>
  edits: Set<string>
  replaced: Set<string>
}

/** The server's own limits, in server/src/icons.ts. */
const ICON_LIMIT = 32
/** Why the server took no photo, with its status, in server/src/photoRoutes.ts. */
export const PHOTO_REFUSALS = {
  blocked: 403,
  broken: 422,
  busy: 503,
  heic: 415,
  not_paid: 402,
  photos_unavailable: 503,
  rate_limited: 429,
  storage_full: 507,
  too_heavy: 422,
  too_large: 413,
  too_many_photos: 409,
  too_many_pixels: 422,
  unsupported_format: 415,
} as const

const UNNAMED_MS = 7 * 24 * 60 * 60 * 1000

export type ServerRequest = {
  body: unknown
  headers: Headers
  method: string
  /** Without the server's address, e.g. `/v1/sync/layout`. */
  path: string
  query: URLSearchParams
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, status })

/**
 * The account server's contract in memory, for tests and stories: one account, any token. What the
 * real server does is tested in integration/. `answer` steps in front of it for one request, and a
 * request waits for a promise it returns.
 */
export function fakeAccountServer({ email = 'person@example.com' } = {}) {
  let entitlement: Entitlement = NO_ENTITLEMENT
  let preview = false
  let billingRevision = 0
  const tries = { checkout: [] as number[], portal: [] as number[] }
  const items: Partial<Record<string, StoredItem>> = {}
  const icons: Record<string, StoredItem> = {}
  /** When the Layout was first found not to name an icon that it still does not. */
  const unnamedSince = new Map<string, number>()
  const memories: Partial<Record<string, Memory>> = {}
  const memoryOf = (name: string) =>
    (memories[name] ??= {
      arrivals: new Map(),
      contents: new Set(),
      edits: new Set(),
      replaced: new Set(),
    })
  const requests: ServerRequest[] = []
  const photos: OwnPhoto[] = []
  let photoRev = 0
  const connections: ListedConnection[] = []
  let tokens = 0
  const googleTries = { connect: [] as number[], token: [] as number[] }
  const photoTag = () => `"${server.history}.photos${photoRev}"`
  const server = {
    /** Connects a Google account, as its person does at Google. */
    addConnection: (address: string): ListedConnection => {
      // Never the same moment twice, as with a clock that stands still in a test.
      const connected = new Date(server.now() + (tokens += 1)).toISOString()
      const existing = connections.find(({ account }) => account === address)
      if (existing) {
        existing.connected = connected
        existing.needsReconnect = false
        return existing
      }
      const connection = {
        account: address,
        calendarKey: `key of ${address}`,
        connected,
        created: new Date(server.now()).toISOString(),
        id: `google-${(tokens += 1)}`,
        needsReconnect: false,
      }
      connections.push(connection)
      return connection
    },
    /** Adds a photo as another device would. */
    addPhoto: (id = `own-${photos.length + 1}-${photoRev}`, upload?: string): OwnPhoto => {
      const photo = {
        bytes: 1000,
        created: new Date(server.now()).toISOString(),
        focus: { x: 50, y: 50 },
        height: 1600,
        id,
        ...(upload ? { upload } : {}),
        width: 2560,
      }
      photos.push(photo)
      photoRev += 1
      return photo
    },
    answer: undefined as
      | ((request: ServerRequest) => Promise<Response | undefined> | Response | undefined)
      | undefined,
    billingAvailable: true,
    connections,
    fetch: async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
      const request: ServerRequest = {
        body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body,
        headers: new Headers(init.headers),
        method: init.method ?? 'GET',
        path: new URL(String(input)).pathname,
        query: new URL(String(input)).searchParams,
      }
      requests.push(request)
      const answered = await Promise.race([
        server.answer?.(request),
        ...(init.signal ? [aborted(init.signal)] : []),
      ])
      const response = answered ?? (await respond(request))
      response.headers.set('date', new Date(server.now()).toUTCString())
      return response
    },
    /** Whether Google is set up there, and answers. */
    googleAvailable: true,
    /** Whether the server has the routes of Google calendars. */
    hasGoogle: true,
    /** Whether the server has the routes of own photos. */
    hasPhotos: true,
    /** Changes when the server starts over a restored dump. */
    history: 'one',
    /** The icons by name, e.g. `icon:abcdefgh`. */
    icons,
    items,
    /** The server's own clock. */
    now: () => Date.now(),
    /** The requests to one path: every conditional read, or every send of an item. */
    of: (method: string, path: string) =>
      requests.filter((request) => request.method === method && request.path.startsWith(path)),
    pending: false,
    photos,
    /** What becomes of the pictures sent: added, or refused with this. */
    photosRefusedWith: undefined as keyof typeof PHOTO_REFUSALS | undefined,
    /** Stores an item as another device would. */
    put: (name: string, value: unknown) => {
      items[name] = { v: (value as { v?: number }).v ?? 1, value }
      memoryOf(name).contents.add(content(value))
      server.rev += 1
      if (name === 'layout') sweep()
    },
    /** Stores an icon as another device would. */
    putIcon: (name: string, value: unknown) => {
      icons[name] = { v: (value as { v?: number }).v ?? 1, value }
      server.rev += 1
      noteNamed()
    },
    requests,
    rev: 0,
    sellingEnabled: false,
    setBilling: (value: { entitlement: Entitlement; preview: boolean }) => {
      if (
        JSON.stringify([entitlement, preview]) !==
        JSON.stringify([value.entitlement, value.preview])
      )
        billingRevision += 1
      entitlement = value.entitlement
      preview = value.preview
    },
    /** Its own address, for the pages it sends people to. */
    url: 'https://lander.logankuzyk.com',
  }

  const tag = () =>
    `${server.history}.${server.rev}${billingRevision ? `.billing${billingRevision}` : ''}`

  const isNamed = (name: string) => isIconNamed(items.layout?.value, iconIdOf(name)!)
  const noteNamed = () => {
    for (const name of Object.keys(icons)) {
      if (isNamed(name)) unnamedSince.delete(name)
      else if (!unnamedSince.has(name)) unnamedSince.set(name, server.now())
    }
  }
  const dropIcon = (name: string) => {
    delete icons[name]
    unnamedSince.delete(name)
  }
  const sweep = () => {
    noteNamed()
    for (const [name, since] of unnamedSince) {
      if (server.now() - since >= UNNAMED_MS) dropIcon(name)
    }
  }

  const respond = async (request: ServerRequest): Promise<Response> => {
    const { body, headers, method, path } = request
    if (path === '/api/auth/email-otp/send-verification-otp') return json({ success: true })
    if (path === '/api/auth/sign-in/email-otp') return json({ token: 'token', user: { email } })
    if (path === '/api/auth/sign-out') return json({ success: true })
    if (path === '/v1/me') return json({ email, entitlement, pending: server.pending, preview })
    if (path === '/v1/devices') return json({ devices: [], pending: false })
    if (path === '/v1/account') return new Response(null, { status: 204 })
    if (method === 'POST' && (path === '/v1/billing/checkout' || path === '/v1/billing/portal')) {
      if (server.pending) return json({ error: 'device_limit' }, 403)
      const checkout = path.endsWith('/checkout')
      if (checkout) {
        if (!server.sellingEnabled && !preview) return json({ error: 'selling_off' }, 403)
        const plan = (body as { plan?: unknown } | null)?.plan
        if (plan !== 'monthly' && plan !== 'yearly') return json({ error: 'bad_plan' }, 422)
        if (capabilities(entitlement, new Date(server.now())).paid)
          return json({ error: 'already_subscribed' }, 409)
      }
      if (!checkout && entitlement.plan !== 'monthly' && entitlement.plan !== 'yearly')
        return json({ error: 'no_billing_profile' }, 404)
      const kind = checkout ? 'checkout' : 'portal'
      tries[kind] = tries[kind].filter((at) => server.now() - at < 60 * 60_000)
      if (tries[kind].length >= (checkout ? 10 : 30)) return json({ error: 'rate_limited' }, 429)
      tries[kind].push(server.now())
      if (!server.billingAvailable) return json({ error: 'billing_unavailable' }, 503)
      return json({
        url: checkout
          ? 'https://checkout.stripe.com/session'
          : 'https://billing.stripe.com/session',
      })
    }
    if (server.hasPhotos && /^\/v1\/photos(\/|$)/.test(path)) return photosAnswer(request)
    if (path.startsWith('/v1/photos')) return json({ error: 'not_found' }, 404)
    if (server.hasGoogle && /^\/v1\/google(\/|$)/.test(path)) return googleAnswer(request)
    if (path.startsWith('/v1/google')) return json({ error: 'not_found' }, 404)
    if (path === '/v1/sync') {
      return headers.get('if-none-match') === `"${tag()}"`
        ? new Response(null, { status: 304 })
        : json({
            entitlement,
            icons: Object.keys(icons),
            items,
            preview,
            rev: server.rev,
            tag: tag(),
          })
    }
    const name = path.replace('/v1/sync/', '')
    if (method === 'GET') {
      const one = icons[name] ?? items[name]
      return one ? json(one) : json({ error: 'not_found' }, 404)
    }
    if (iconIdOf(name) !== undefined) return putIcon(name, body as SentValue)
    if (!(name in syncedShapes)) return json({ error: 'unknown_item' }, 404)
    return put(name as SyncedItemKey, body as SentValue)
  }

  /** As server/src/googleRoutes.ts answers. */
  const googleAnswer = ({ method, path }: ServerRequest): Response => {
    if (server.pending) return json({ error: 'device_limit' }, 403)
    const { revokeAt, state } = capabilities(entitlement, new Date(server.now())).calendar
    const refusal = () => {
      if (state === 'paused') return json({ error: 'lapsed', revokeAt }, 409)
      if (state === 'off') return json({ error: 'not_paid' }, 402)
      return server.googleAvailable ? undefined : json({ error: 'google_unavailable' }, 503)
    }
    const isOver = (kind: keyof typeof googleTries, most: number) => {
      googleTries[kind] = googleTries[kind].filter((at) => server.now() - at < 60 * 60_000)
      if (googleTries[kind].length >= most) return true
      googleTries[kind].push(server.now())
      return false
    }
    const [id, part] = path.split('/').slice(3)
    if (id === undefined && method === 'GET') return json({ connections, limit: 5 })
    if (id === 'connect' && method === 'POST') {
      const refused = refusal()
      if (refused) return refused
      if (isOver('connect', 30)) return json({ error: 'rate_limited' }, 429)
      return json({ url: `${server.url}/google/connect?link=${(tokens += 1)}` })
    }
    const at = connections.findIndex((connection) => connection.id === id)
    if (part === 'token' && method === 'POST') {
      if (isOver('token', 300)) return json({ error: 'rate_limited' }, 429)
      const refused = refusal()
      if (refused) return refused
      if (at < 0) return json({ error: 'not_found' }, 404)
      if (connections[at]!.needsReconnect) return json({ error: 'needs_reconnect' }, 409)
      return json({
        accessToken: `secret-${id}-${(tokens += 1)}`,
        expiresAt: new Date(server.now() + 60 * 60_000).toISOString(),
      })
    }
    if (method === 'DELETE' && at >= 0) {
      connections.splice(at, 1)
      return new Response(null, { status: 204 })
    }
    return json({ error: 'not_found' }, 404)
  }

  /** As server/src/photoRoutes.ts answers. */
  const photosAnswer = ({ body, headers, method, path, query }: ServerRequest): Response => {
    const refuse = (error: keyof typeof PHOTO_REFUSALS) => json({ error }, PHOTO_REFUSALS[error])
    if (server.pending) return json({ error: 'device_limit' }, 403)
    const [id, part] = path.split('/').slice(3)
    if (id === undefined) {
      if (method === 'PUT') {
        if (server.photosRefusedWith === 'blocked') return refuse('blocked')
        if (!capabilities(entitlement, new Date(server.now())).canUpload) return refuse('not_paid')
        if (photos.length >= PAID.photos) return refuse('too_many_photos')
        if ((body as Blob).size > PHOTO_MAX_BYTES) return refuse('too_large')
        if (server.photosRefusedWith) return refuse(server.photosRefusedWith)
        return json(server.addPhoto(undefined, query.get('upload') ?? undefined), 201)
      }
      const etag = photoTag()
      return headers.get('if-none-match') === etag
        ? new Response(null, { headers: { etag }, status: 304 })
        : new Response(JSON.stringify({ limit: PAID.photos, photos }), {
            headers: { 'content-type': 'application/json', etag },
          })
    }
    const at = photos.findIndex((photo) => photo.id === id)
    const photo = photos[at]
    if (part === 'focus' && method === 'PUT') {
      const { x, y } = (body ?? {}) as { x?: unknown; y?: unknown }
      const isIn = (value: unknown): value is number =>
        typeof value === 'number' && value >= 0 && value <= 100
      if (!isIn(x) || !isIn(y)) return json({ error: 'invalid' }, 422)
      if (!photo) return json({ error: 'not_found' }, 404)
      photo.focus = { x, y }
      photoRev += 1
      return json({ focus: { x, y } })
    }
    if (!photo) return json({ error: 'not_found' }, 404)
    if (method === 'DELETE') {
      photos.splice(at, 1)
      photoRev += 1
      return new Response(null, { status: 204 })
    }
    return new Response(new Uint8Array(part === 'thumbnail' ? 100 : 900), {
      headers: { 'content-type': 'image/webp' },
    })
  }

  /** As `Icons.add` decides. */
  const putIcon = (name: string, { dryRun, value }: SentValue) => {
    if (itemBytes(name, value) > 8192) return json({ error: 'too_large' }, 413)
    if (!syncedIcon.check(value).ok) return json({ error: 'invalid' }, 422)
    const stored = icons[name]
    if (stored) {
      return content(stored.value) === content(value)
        ? json({ changed: false, rev: server.rev })
        : json({ error: 'other_content' }, 409)
    }
    const excess = Object.keys(icons).length - ICON_LIMIT + 1
    const spare = [...unnamedSince].sort(([, one], [, other]) => one - other)
    if (excess > spare.length) return json({ error: 'too_many_icons' }, 409)
    if (dryRun) return json({ changed: true, rev: server.rev + 1 })
    for (const [other] of spare.slice(0, Math.max(excess, 0))) dropIcon(other)
    server.putIcon(name, value)
    return json({ changed: true, rev: server.rev })
  }

  /** As `SettingsStore.put` decides; integration/contract.test.ts holds the two against each other. */
  const put = async (name: SyncedItemKey, { dryRun, edit, over, value }: SentValue) => {
    const shape = syncedShapes[name]
    if (itemBytes(name, value) > 8192) return json({ error: 'too_large' }, 413)
    const checked = shape.check(value)
    // A newer Layout is kept, unread, for the devices that know it.
    const isNewer =
      name === 'layout' &&
      hasNewerVersion(value, shape.version) &&
      v.safeParse(shape.schema, value).success
    if (!checked.ok && !isNewer) return json({ error: 'invalid' }, 422)
    const version = (value as { v?: number }).v ?? 1
    const stored = items[name]
    if (stored && (version < stored.v || stored.v > shape.version)) {
      return json({ error: 'older_version', storedV: stored.v }, 409)
    }
    const said = content(value)
    const current = stored && content(stored.value)
    const { arrivals, contents, edits, replaced } = memoryOf(name)
    const remember = () => {
      if (!edit) return
      for (const hash of edit.replaced ?? []) replaced.add(hash)
      edits.add(edit.id)
    }
    if (said === current) {
      remember()
      return json({ changed: false, rev: server.rev })
    }
    if (!shape.merges) {
      if (edit) {
        const hasArrivedSince = edit.base !== undefined && (arrivals.get(said) ?? 0) > edit.base
        if (edits.has(edit.id) || hasArrivedSince) return json({ error: 'already_taken' }, 409)
      } else {
        const isKnown = contents.has(said) || replaced.has(await contentHash(said))
        const isLater = over !== undefined && current && over === (await contentHash(current))
        if (isKnown && !isLater) return json({ error: 'held_before' }, 409)
      }
      if (dryRun) return json({ changed: true, rev: server.rev + 1 })
      if (!edit) arrivals.set(said, server.rev + 1)
      remember()
    }
    server.put(name, value)
    return json({ changed: true, rev: server.rev })
  }
  return server
}

/** Rejects when the request is given up, as `fetch` does. */
const aborted = (signal: AbortSignal) =>
  new Promise<never>((_resolve, reject) => {
    const give = () => reject(new DOMException('Aborted', 'AbortError'))
    if (signal.aborted) give()
    else signal.addEventListener('abort', give)
  })
