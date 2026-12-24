import { itemBytes, type SyncedItemKey, syncedShapes } from '@/sync/shapes'

type StoredItem = { v: number; value: unknown }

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
  const items: Partial<Record<string, StoredItem>> = {}
  const requests: ServerRequest[] = []
  const server = {
    answer: undefined as
      | ((request: ServerRequest) => Promise<Response | undefined> | Response | undefined)
      | undefined,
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
      return answered ?? respond(request)
    },
    items,
    /** The requests to one path: every conditional read, or every send of an item. */
    of: (method: string, path: string) =>
      requests.filter((request) => request.method === method && request.path.startsWith(path)),
    /** Stores an item as another device would. */
    put: (name: string, value: unknown) => {
      items[name] = { v: (value as { v?: number }).v ?? 1, value }
      server.rev += 1
    },
    requests,
    rev: 0,
  }

  const respond = ({ body, headers, method, path }: ServerRequest): Response => {
    if (path === '/api/auth/email-otp/send-verification-otp') return json({ success: true })
    if (path === '/api/auth/sign-in/email-otp') return json({ token: 'token', user: { email } })
    if (path === '/api/auth/sign-out') return json({ success: true })
    if (path === '/v1/me') return json({ email, pending: false })
    if (path === '/v1/devices') return json({ devices: [], pending: false })
    if (path === '/v1/account') return new Response(null, { status: 204 })
    if (path === '/v1/sync') {
      return headers.get('if-none-match') === `"${server.rev}"`
        ? new Response(null, { status: 304 })
        : json({ items, rev: server.rev })
    }
    const name = path.replace('/v1/sync/', '')
    if (method !== 'PUT' || !(name in syncedShapes)) return json({ error: 'unknown_item' }, 404)
    const { value } = body as { value: unknown }
    if (itemBytes(name, value) > 8192) return json({ error: 'too_large' }, 413)
    const checked = syncedShapes[name as SyncedItemKey].check(value)
    if (!checked.ok) return json({ error: 'invalid' }, 422)
    const stored = items[name]
    if (stored && checked.v < stored.v) {
      return json({ error: 'older_version', storedV: stored.v }, 409)
    }
    const changed = JSON.stringify(stored?.value) !== JSON.stringify(value)
    if (changed) server.put(name, value)
    return json({ changed, rev: server.rev })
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
