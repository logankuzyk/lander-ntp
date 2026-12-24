import * as v from 'valibot'

import { capabilities } from '@/billing/shared/capabilities'
import { type Entitlement, NO_ENTITLEMENT } from '@/billing/shared/entitlement'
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
const UNNAMED_MS = 7 * 24 * 60 * 60 * 1000

export type ServerRequest = {
  body: unknown
  headers: Headers
  method: string
  /** Without the server's address, e.g. `/v1/sync/layout`. */
  path: string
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
  const server = {
    answer: undefined as
      | ((request: ServerRequest) => Promise<Response | undefined> | Response | undefined)
      | undefined,
    billingAvailable: true,
    fetch: async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
      const request: ServerRequest = {
        body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
        headers: new Headers(init.headers),
        method: init.method ?? 'GET',
        path: new URL(String(input)).pathname,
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

  const respond = async ({ body, headers, method, path }: ServerRequest): Promise<Response> => {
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
