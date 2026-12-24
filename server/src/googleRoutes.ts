import type { Context, Env, Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { createHash, randomBytes } from 'node:crypto'

import {
  type ConnectRefusal,
  type GoogleConnections,
  maximumConnections,
  type TokenRefusal,
} from './googleConnections.js'
import type { GoogleGateway } from './googleGateway.js'
import { HourlyLimit } from './hourlyLimit.js'
import { connectPage, googleHeaders, type GoogleOutcome, outcomePage } from './pages/googlePages.js'

const connectPath = '/google/connect'
/** Google has to have this address on its list for the client. */
export const callbackPath = '/google/callback'
/** From the button in the extension to Google's answer. */
const openForMs = 10 * 60 * 1000
const connectsAnHour = 30
/** For five connections in the tabs of one device, each of which asks for itself. */
const tokensAnHour = 300

const statuses = {
  google_unavailable: 503,
  lapsed: 409,
  needs_reconnect: 409,
  not_found: 404,
  not_paid: 402,
} as const satisfies Record<TokenRefusal, number>

const outcomes = {
  connected: 'connected',
  google_unavailable: 'failed',
  lapsed: 'notPaid',
  missing_scopes: 'missing',
  not_paid: 'notPaid',
  too_many_connections: 'tooMany',
} as const satisfies Record<'connected' | ConnectRefusal, GoogleOutcome>

type Account = { Variables: { email: string; sessionId: string; userId: string } }

type Dependencies = {
  clock: { now: () => Date }
  connections: GoogleConnections
  gateway?: GoogleGateway
  /** When the connections of the account are revoked, for one that has lapsed. */
  revokeAt: (accountId: string) => string | null
  serverUrl: string
}

/** A connecting that was begun. It is for the browser that opens its page first, and for no other. */
type Attempt = { accountId: string; browser?: string; email: string; until: number }

const secret = () => randomBytes(32).toString('base64url')
const hash = (value: string) => createHash('sha256').update(value).digest('base64url')

/**
 * The routes of the Google connections. The two pages have no session, as a person comes to them from
 * a link and from Google. What stands for it is the link, once, and a cookie that only the browser with
 * the first page has. Without the cookie, someone could send Google's page of their own connecting to
 * another person, and see that person's calendars.
 */
export function serveGooglePages<E extends Env>(app: Hono<E>, attempts: GoogleAttempts): void {
  app.get(connectPath, (context) => attempts.open(context))
  app.get(callbackPath, (context) => attempts.finish(context))
}

export class GoogleAttempts {
  /** By the hash of the state, which is in the link and goes through Google. In memory only. */
  private readonly attempts = new Map<string, Attempt>()
  private readonly cookie: { name: string; secure: boolean }

  constructor(private readonly dependencies: Dependencies) {
    const secure = dependencies.serverUrl.startsWith('https:')
    this.cookie = { name: secure ? '__Host-google' : 'google', secure }
  }

  /** The address of the page that a new connecting begins at. */
  begin(accountId: string, email: string): string {
    const now = this.now()
    for (const [key, { until }] of this.attempts) if (until <= now) this.attempts.delete(key)
    const state = secret()
    this.attempts.set(hash(state), { accountId, email, until: now + openForMs })
    return `${this.dependencies.serverUrl}${connectPath}?state=${state}`
  }

  async finish(context: Context) {
    const state = context.req.query('state') ?? ''
    const attempt = this.find(state)
    const browser = getCookie(context, this.cookie.name)
    if (!attempt?.browser || !browser || attempt.browser !== hash(browser)) {
      return this.say(context, callbackPath, 'expired')
    }
    // Once, whatever comes of it.
    this.attempts.delete(hash(state))
    const code = context.req.query('code')
    if (!code) {
      const isDenied = context.req.query('error') === 'access_denied'
      return this.say(context, callbackPath, isDenied ? 'denied' : 'failed')
    }
    const result = await this.dependencies.connections.connect(attempt.accountId, code)
    return this.say(context, callbackPath, outcomes[result])
  }

  open(context: Context) {
    const state = context.req.query('state') ?? ''
    const attempt = this.find(state)
    const { gateway } = this.dependencies
    if (!attempt || !gateway) return this.say(context, connectPath, 'expired')
    const given = getCookie(context, this.cookie.name)
    if (attempt.browser && (!given || attempt.browser !== hash(given))) {
      return this.say(context, connectPath, 'expired')
    }
    // One that is there already is kept, for two connectings side by side.
    const browser = given && /^[\w-]{43}$/.test(given) ? given : secret()
    attempt.browser = hash(browser)
    setCookie(context, this.cookie.name, browser, {
      httpOnly: true,
      maxAge: openForMs / 1000,
      path: '/',
      // Google leads back here with a link, which `Strict` would leave it out of.
      sameSite: 'Lax',
      secure: this.cookie.secure,
    })
    const html = connectPage(connectPath, attempt.email, gateway.consentUrl(state))
    return context.html(html, 200, googleHeaders)
  }

  private find(state: string): Attempt | undefined {
    const attempt = this.attempts.get(hash(state))
    return attempt && attempt.until > this.now() ? attempt : undefined
  }

  private now(): number {
    return this.dependencies.clock.now().getTime()
  }

  private say(context: Context, path: string, outcome: GoogleOutcome) {
    const isGood = outcome === 'connected'
    return context.html(outcomePage(path, outcome), isGood ? 200 : 400, googleHeaders)
  }
}

/** The routes for a device that is signed in. */
export function serveGoogle<E extends Account & Env>(
  app: Hono<E>,
  attempts: GoogleAttempts,
  { clock, connections, revokeAt }: Dependencies,
): void {
  const connects = new HourlyLimit(connectsAnHour)
  const tokens = new HourlyLimit(tokensAnHour)
  const now = () => clock.now().getTime()
  const refuse = (context: Context<E>, error: TokenRefusal) =>
    context.json(
      error === 'lapsed' ? { error, revokeAt: revokeAt(context.get('userId')) } : { error },
      statuses[error],
    )

  app.get('/v1/google', (context) => {
    context.header('Cache-Control', 'no-store')
    return context.json({
      connections: connections.list(context.get('userId')),
      limit: maximumConnections,
    })
  })

  app.post('/v1/google/connect', (context) => {
    const accountId = context.get('userId')
    const refusal = connections.refusal(accountId)
    if (refusal) return refuse(context, refusal)
    if (!connects.take(accountId, now())) return context.json({ error: 'rate_limited' }, 429)
    return context.json({ url: attempts.begin(accountId, context.get('email')) })
  })

  app.post('/v1/google/:id/token', async (context) => {
    const body: unknown = await context.req.json().catch(() => undefined)
    const isFresh =
      typeof body === 'object' && body !== null && 'fresh' in body && body.fresh === true
    if (!tokens.take(context.get('sessionId'), now())) {
      return context.json({ error: 'rate_limited' }, 429)
    }
    const id = context.req.param('id')
    const answer = await connections.accessToken(context.get('userId'), id, { isFresh })
    if (typeof answer === 'string') return refuse(context, answer)
    context.header('Cache-Control', 'no-store')
    return context.json(answer)
  })

  app.delete('/v1/google/:id', async (context) => {
    const isGone = await connections.disconnect(context.get('userId'), context.req.param('id'))
    return isGone ? context.body(null, 204) : context.json({ error: 'not_found' }, 404)
  })
}
