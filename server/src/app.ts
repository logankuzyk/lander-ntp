import { type Context, type Handler, Hono, type MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import type { DatabaseSync } from 'node:sqlite'

import { endAccount } from './accountDeletion.js'
import { createAuth, type Mailer } from './auth.js'
import { publishDeletedIds } from './backups.js'
import { Checkouts, readPlan } from './checkout.js'
import type { ServerConfig } from './config.js'
import { Devices } from './devices.js'
import { Entitlements } from './entitlements.js'
import { errorKind } from './errors.js'
import { GoogleConnections } from './googleConnections.js'
import type { GoogleGateway } from './googleGateway.js'
import { GoogleAttempts, serveGoogle, serveGooglePages } from './googleRoutes.js'
import type { ImageProcessor } from './images.js'
import { MailLimits } from './mailLimits.js'
import type { ObjectStore } from './objectStore.js'
import { servePages } from './pages/pages.js'
import { PaidTwice } from './paidTwice.js'
import { photosPath, servePhotos } from './photoRoutes.js'
import { Photos } from './photos.js'
import { Portal } from './portal.js'
import { giveToReviewer, isReviewer, reviewerKind, takeBackFromReviewers } from './reviewers.js'
import type { Seal } from './seal.js'
import { readMark, SettingsStore } from './settingsStore.js'
import { StripeEvents } from './stripeEvents.js'
import type { StripeGateway } from './stripeGateway.js'
import { StripeReconciler } from './stripeReconcile.js'
import { log, Subscriptions } from './subscriptions.js'
import type { Sweeps } from './sweeps.js'
import { pruneExpiredSyncWrites } from './syncWriteLimit.js'

const maximumBodyBytes = 16 * 1024
const maximumEventBytes = 256 * 1024
const ipWindowMs = 60 * 1000
const ipSendLimit = 3

export type AppDependencies = {
  clock: { now: () => Date }
  config: ServerConfig
  db: DatabaseSync
  deletedIdsPublishTimeoutMs?: number
  getClientAddress: (context: Context) => string | undefined
  /** Left out when Google is not configured. */
  google?: { gateway: GoogleGateway; seal: Seal }
  mailer: Mailer
  objectStore: ObjectStore
  /** Left out when own photos are off. */
  photos?: { images: ImageProcessor; store: ObjectStore }
  /** Left out when Stripe is not configured. */
  stripe?: StripeGateway
  /** Where the work for each night is registered. */
  sweeps?: Sweeps
}

export async function createApp(dependencies: AppDependencies) {
  const { db } = dependencies
  db.exec(`CREATE TABLE IF NOT EXISTS deleted_account (
    user_id TEXT PRIMARY KEY,
    deleted_at TEXT NOT NULL
  )`)
  const devicesRef: { value?: Devices } = {}
  const entitlementsRef: { value?: Entitlements } = {}
  const mailLimits = new MailLimits(dependencies.clock)
  const auth = await createAuth({ ...dependencies, mailLimits }, async (session) => {
    if (!devicesRef.value || !entitlementsRef.value) {
      throw new Error('Devices are not initialized')
    }
    const user = db.prepare('SELECT email FROM user WHERE id = ?').get(session.userId) as
      { email: string } | undefined
    const reviewer = user && reviewerKind(dependencies.config, user.email)
    // First, as the plan says how many devices there may be.
    const isPlanGiven =
      reviewer !== undefined && giveToReviewer(entitlementsRef.value, session.userId, reviewer)
    devicesRef.value.admit(session.userId, session.id, reviewer !== undefined)
    if (isPlanGiven) devicesRef.value.reconcile(session.userId)
  })
  const entitlements = new Entitlements(db, dependencies.clock)
  entitlementsRef.value = entitlements
  takeBackFromReviewers(entitlements, dependencies.config)
  const deviceLimit = (userId: string) => entitlements.capabilities(userId).devices
  const devices = new Devices(db, deviceLimit, dependencies.clock)
  devicesRef.value = devices
  const app = new Hono<{ Variables: { email: string; sessionId: string; userId: string } }>()
  const settings = new SettingsStore(db, dependencies.clock)
  const { billing, serverUrl } = dependencies.config
  const photos = new Photos({
    ...dependencies.photos,
    clock: dependencies.clock,
    db,
    entitlements,
    totalBytes: dependencies.config.photos?.totalBytes,
  })
  if (photos.isOn) {
    dependencies.sweeps?.register('photos', async (signal) => {
      await photos.sweep(signal)
    })
  }
  const connections = new GoogleConnections({
    clock: dependencies.clock,
    db,
    entitlements,
    google: dependencies.google,
  })
  // Also without Google, as a Lapse still ends connections that were made before it was turned off.
  dependencies.sweeps?.register('google', (signal) => connections.sweep(signal))
  const googleDependencies = {
    clock: dependencies.clock,
    connections,
    gateway: dependencies.google?.gateway,
    revokeAt: (accountId: string) => entitlements.capabilities(accountId).calendar.revokeAt,
    serverUrl,
  }
  const attempts = new GoogleAttempts(googleDependencies)
  const checkouts = new Checkouts({
    billing,
    clock: dependencies.clock,
    serverUrl,
    stripe: dependencies.stripe,
  })
  const portal = new Portal({
    clock: dependencies.clock,
    entitlements,
    serverUrl,
    stripe: dependencies.stripe,
  })
  let stripeEvents: StripeEvents | undefined
  let subscriptions: Subscriptions | undefined
  if (dependencies.stripe && billing?.prices && billing.webhookSecret) {
    const { clock, stripe } = dependencies
    const { mailReplyTo } = dependencies.config
    // One for the events, the sweep and deletions, so that they take turns.
    subscriptions = new Subscriptions({
      clock,
      db,
      devices,
      entitlements,
      // The owner reads what comes to that address.
      ...(mailReplyTo
        ? {
            paidTwice: new PaidTwice({
              clock,
              db,
              send: (message) =>
                mailLimits.send(message.to, () => dependencies.mailer.send(message)),
              to: mailReplyTo,
            }),
          }
        : {}),
      prices: billing.prices,
      stripe,
    })
    stripeEvents = new StripeEvents({ clock, db, entitlements, stripe, subscriptions })
    const reconciler = new StripeReconciler({ clock, entitlements, stripe, subscriptions })
    dependencies.sweeps?.register('stripe', async (signal) => {
      const counts = await reconciler.run({ signal })
      log('info', { type: 'reconcile' }, 'Reconciled', counts)
    })
  }
  const syncWrites = new Map<string, number[]>()
  const ipSends = new Map<string, number[]>()

  // Before everything that can answer, so that no request goes unlogged.
  app.use('*', async (context, next) => {
    const startedAt = performance.now()
    await next()
    console.info(
      JSON.stringify({
        durationMs: Math.round(performance.now() - startedAt),
        route: context.req.routePath ?? '/*',
        status: context.res.status,
      }),
    )
  })

  // Stripe has no session and is no web page, and its events are longer than what devices send, so
  // this comes before all that is for them.
  const webhookPath = '/v1/stripe/webhook'
  app.post(
    webhookPath,
    bodyLimit({
      maxSize: maximumEventBytes,
      onError: (context) => context.json({ error: 'too_large' }, 413),
    }),
    async (context) => {
      if (!stripeEvents) return context.json({ error: 'billing_unavailable' }, 503)
      const result = await stripeEvents.handle(
        new Uint8Array(await context.req.arrayBuffer()),
        context.req.header('stripe-signature'),
      )
      if (result === 'bad_signature') return context.json({ error: result }, 400)
      // Stripe sends it again.
      if (result === 'failed') return context.json({ error: 'internal_error' }, 500)
      return context.json({ ok: true })
    },
  )
  app.all(webhookPath, (context) => context.json({ error: 'not_found' }, 404))

  // Before the CORS headers too, as no other page has a reason to read these.
  servePages(app, billing?.sellingEnabled ?? false)
  serveGooglePages(app, attempts)

  app.use(
    '*',
    cors({
      allowHeaders: ['authorization', 'content-type', 'if-none-match'],
      allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      exposeHeaders: ['date', 'etag', 'set-auth-token'],
      maxAge: 600,
      origin: '*',
    }),
  )

  const limitBody = bodyLimit({
    maxSize: maximumBodyBytes,
    onError: (context) => context.json({ error: 'too_large' }, 413),
  })
  // A picture is longer, and its route limits it once it is known who sends it.
  app.use('*', (context, next) =>
    context.req.method === 'PUT' && context.req.path === photosPath
      ? next()
      : limitBody(context, next),
  )

  app.get('/health', (context) => {
    try {
      db.prepare('SELECT 1').get()
      return context.json({ ok: true })
    } catch {
      return context.json({ error: 'unavailable' }, 503)
    }
  })

  const limitCodeRequests: MiddlewareHandler = async (context, next) => {
    let body: unknown
    try {
      body = await context.req.raw.clone().json()
    } catch {
      await next()
      return
    }
    if (
      typeof body !== 'object' ||
      body === null ||
      !('email' in body) ||
      typeof body.email !== 'string' ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)
    ) {
      await next()
      return
    }

    const email = body.email.trim().toLowerCase()
    const now = dependencies.clock.now().getTime()
    const trustedProxyAddress = dependencies.config.trustProxyHeader
      ? context.req.header(dependencies.config.trustProxyHeader)?.trim()
      : undefined
    const ip = trustedProxyAddress || dependencies.getClientAddress(context) || 'unknown'
    for (const [address, sentAt] of ipSends) {
      const activeSends = sentAt.filter((time) => now - time < ipWindowMs)
      if (activeSends.length === 0) {
        ipSends.delete(address)
      } else {
        ipSends.set(address, activeSends)
      }
    }
    const recentIpSends = ipSends.get(ip) ?? []
    if (recentIpSends.length >= ipSendLimit) return context.json({ error: 'rate_limited' }, 429)
    recentIpSends.push(now)
    ipSends.set(ip, recentIpSends)

    // The only code the email's words fit, and the only one the extension asks for.
    if (!('type' in body) || body.type !== 'sign-in') {
      return context.json({ error: 'invalid' }, 422)
    }

    if (isReviewer(dependencies.config, email)) {
      await next()
      return
    }
    if (!(await mailLimits.hold(email, next))) return context.json({ error: 'rate_limited' }, 429)
  }

  const refusePendingDevice: MiddlewareHandler = async (context, next) => {
    devices?.pruneExpired()
    const session = await auth.api.getSession({
      headers: context.req.raw.headers,
      query: { disableRefresh: true },
    })
    if (session && devices?.isPending(session.user.id, session.session.id)) {
      return context.json({ error: 'device_limit' }, 403)
    }
    await next()
  }

  // Better Auth has many more routes, some of which send mail. Only the ones the extension calls
  // are served; the rest are not found.
  const handleAuth: Handler = (context) => auth.handler(context.req.raw)
  app.post(
    '/api/auth/email-otp/send-verification-otp',
    limitCodeRequests,
    refusePendingDevice,
    handleAuth,
  )
  app.post('/api/auth/sign-in/email-otp', refusePendingDevice, handleAuth)
  // The extension sends no body and no content type here. The HTTP server still gives the request an
  // empty body, which Better Auth refuses for having no type, so it gets one without.
  app.post('/api/auth/sign-out', ({ req }) =>
    auth.handler(new Request(req.url, { headers: req.raw.headers, method: 'POST' })),
  )

  app.use('/v1/*', async (context, next) => {
    // Devices go by this and not by their own clocks, which can be wrong.
    context.header('Date', dependencies.clock.now().toUTCString())
    devices?.pruneExpired()
    const session = await auth.api.getSession({ headers: context.req.raw.headers })
    if (!session) return context.json({ error: 'signed_out' }, 401)
    context.set('userId', session.user.id)
    context.set('email', session.user.email)
    context.set('sessionId', session.session.id)
    const pending = devices?.isPending(session.user.id, session.session.id) ?? false
    const path = new URL(context.req.url).pathname
    const allowedForPending =
      (context.req.method === 'GET' && (path === '/v1/me' || path === '/v1/devices')) ||
      (context.req.method === 'DELETE' && path.startsWith('/v1/devices/'))
    if (pending && !allowedForPending) return context.json({ error: 'device_limit' }, 403)
    settings.touch(session.user.id, dependencies.clock.now())
    await next()
  })

  app.get('/v1/me', async (context) => {
    const session = await auth.api.getSession({ headers: context.req.raw.headers })
    if (!session) return context.json({ error: 'signed_out' }, 401)
    return context.json({
      deviceId: session.session.id,
      email: session.user.email,
      entitlement: entitlements.view(session.user.id),
      limit: deviceLimit(session.user.id),
      pending: devices?.isPending(session.user.id, session.session.id) ?? false,
      preview: entitlements.isPreview(session.user.id),
    })
  })

  app.get('/v1/devices', (context) => {
    return context.json(devices.list(context.get('userId'), context.get('sessionId')))
  })

  app.delete('/v1/devices/:id', (context) => {
    devices?.remove(context.get('userId'), context.req.param('id'), context.get('sessionId'))
    return context.body(null, 204)
  })

  app.delete('/v1/account', async (context) => {
    const { clock } = dependencies
    const result = await endAccount(
      { clock, connections, db, entitlements, photos, subscriptions },
      context.get('userId'),
    )
    if (result === 'billing_unavailable') return context.json({ error: result }, 503)
    if (result === 'deleted') {
      const controller = new AbortController()
      let timeout: NodeJS.Timeout | undefined
      try {
        const timedOut = new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(() => {
            const error = new Error('Deleted account list publication timed out')
            controller.abort(error)
            reject(error)
          }, dependencies.deletedIdsPublishTimeoutMs ?? 5_000)
        })
        await Promise.race([
          publishDeletedIds(
            db,
            dependencies.objectStore,
            dependencies.clock.now(),
            controller.signal,
          ),
          timedOut,
        ])
      } catch (error) {
        console.error('Deleted account list publication failed', errorKind(error))
      } finally {
        if (timeout) clearTimeout(timeout)
      }
    }
    return context.body(null, 204)
  })

  app.get('/v1/sync', (context) => {
    const userId = context.get('userId')
    const snapshot = settings.get(userId)
    // Before the view: the account tools write from a second process, and a change between the two
    // must leave the device with the older tag, so that it asks again.
    const entitlementRev = entitlements.rev(userId)
    const entitlement = entitlements.view(userId)
    const preview = entitlements.isPreview(userId)
    const tag = `${settings.tag(snapshot.rev)}.${entitlementRev}`
    const etag = `"${tag}"`
    context.header('Cache-Control', 'no-store')
    context.header('ETag', etag)
    if (context.req.header('If-None-Match') === etag) return context.body(null, 304)
    return context.json({ ...snapshot, entitlement, preview, tag })
  })

  app.get('/v1/sync/:item', (context) => {
    context.header('Cache-Control', 'no-store')
    const item = settings.getOne(context.get('userId'), context.req.param('item'))
    return item ? context.json(item) : context.json({ error: 'not_found' }, 404)
  })

  app.put('/v1/sync/:item', async (context) => {
    const now = dependencies.clock.now().getTime()
    const sessionId = context.get('sessionId')
    pruneExpiredSyncWrites(syncWrites, now)
    const writes = syncWrites.get(sessionId) ?? []
    if (writes.length >= 60) return context.json({ error: 'rate_limited' }, 429)
    writes.push(now)
    syncWrites.set(sessionId, writes)

    let body: unknown
    try {
      body = await context.req.json()
    } catch {
      return context.json({ error: 'invalid' }, 422)
    }
    if (typeof body !== 'object' || body === null || !('value' in body)) {
      return context.json({ error: 'invalid' }, 422)
    }
    const mark = readMark(body)
    if (!mark) return context.json({ error: 'invalid' }, 422)
    const result = settings.put(context.get('userId'), context.req.param('item'), body.value, mark)
    if (result === 'unknown_item') return context.json({ error: result }, 404)
    if (result === 'too_large') return context.json({ error: result }, 413)
    if (result === 'invalid') return context.json({ error: result }, 422)
    if (result === 'older_version') {
      const storedV = settings.getOne(context.get('userId'), context.req.param('item'))?.v
      return context.json({ error: result, storedV }, 409)
    }
    if (typeof result === 'string') return context.json({ error: result }, 409)
    return context.json({ changed: result.changed, rev: result.rev })
  })

  app.post('/v1/billing/checkout', async (context) => {
    const accountId = context.get('userId')
    if (!billing?.sellingEnabled && !entitlements.isPreview(accountId)) {
      return context.json({ error: 'selling_off' }, 403)
    }
    const plan = readPlan(await context.req.json().catch(() => undefined))
    if (!plan) return context.json({ error: 'bad_plan' }, 422)
    if (entitlements.capabilities(accountId).paid) {
      return context.json({ error: 'already_subscribed' }, 409)
    }
    const result = await checkouts.start({ accountId, email: context.get('email'), plan })
    if (result === 'rate_limited') return context.json({ error: result }, 429)
    if (result === 'billing_unavailable') return context.json({ error: result }, 503)
    return context.json({ url: result.url })
  })

  app.post('/v1/billing/portal', async (context) => {
    const result = await portal.open(context.get('userId'))
    if (result === 'no_billing_profile') return context.json({ error: result }, 404)
    if (result === 'rate_limited') return context.json({ error: result }, 429)
    if (result === 'billing_unavailable') return context.json({ error: result }, 503)
    return context.json({ url: result.url })
  })

  serveGoogle(app, attempts, googleDependencies)
  servePhotos(app, { clock: dependencies.clock, photos })

  app.notFound((context) => context.json({ error: 'not_found' }, 404))
  app.onError((error, context) => {
    // Only the kind of error, as its message can hold what the caller sent.
    console.error(JSON.stringify({ error: errorKind(error), level: 'error', source: 'server' }))
    return context.json({ error: 'internal_error' }, 500)
  })

  return app
}
