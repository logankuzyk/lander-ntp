import type { Context, Env, Hono } from 'hono'
import { createHash } from 'node:crypto'

import { PAID } from '@/billing/shared/plans.js'

import { HourlyLimit } from './hourlyLimit.js'
import { maximumPictureBytes } from './images.js'
import type { AddRefusal, Photos, PhotoSize } from './photos.js'

export const photosPath = '/v1/photos'

/** Each picture is in memory from its first byte until it is stored, at up to 25 MB. */
const picturesAtOnce = 3
/** Enough to fill an account twice, and to show every photo on each of its devices. */
const uploadsAnHour = 200
const readsAnHour = 3000

const refusals = {
  blocked: 403,
  broken: 422,
  busy: 503,
  heic: 415,
  not_paid: 402,
  photos_unavailable: 503,
  storage_full: 507,
  too_heavy: 422,
  too_large: 413,
  too_many_photos: 409,
  too_many_pixels: 422,
  unsupported_format: 415,
} as const satisfies Record<AddRefusal, number>

/** A device's own name for an upload. Any other is left out. */
const uploadName = /^[\w-]{1,64}$/

type Account = { Variables: { userId: string } }

type Dependencies = { clock: { now: () => Date }; photos: Photos }

/** The routes of own photos, for a device that is signed in. The body of an upload has its own limit. */
export function servePhotos<E extends Account & Env>(
  app: Hono<E>,
  { clock, photos }: Dependencies,
): void {
  const uploads = new HourlyLimit(uploadsAnHour)
  const reads = new HourlyLimit(readsAnHour)
  /** The accounts with a picture on its way. One each, so that nobody takes up every place. */
  const uploading = new Set<string>()
  const now = () => clock.now().getTime()
  // As a photo leaves the browser when its person signs out, no copy may stay in the HTTP cache.
  const keepNoCopy = (context: Context) => context.header('Cache-Control', 'no-store')

  app.get(photosPath, (context) => {
    const list = { limit: PAID.photos, photos: photos.list(context.get('userId')) }
    const etag = `"${createHash('sha256').update(JSON.stringify(list)).digest('hex')}"`
    keepNoCopy(context)
    context.header('ETag', etag)
    if (context.req.header('If-None-Match') === etag) return context.body(null, 304)
    return context.json(list)
  })

  app.put(photosPath, async (context) => {
    const accountId = context.get('userId')
    const refuse = (error: AddRefusal) => context.json({ error }, refusals[error])
    // All that can be said before the picture is read.
    const refusal = photos.refusal(accountId)
    if (refusal) return refuse(refusal)
    if (Number(context.req.header('content-length')) > maximumPictureBytes) {
      return refuse('too_large')
    }
    if (uploading.has(accountId) || uploading.size >= picturesAtOnce) return refuse('busy')
    if (!uploads.take(accountId, now())) return context.json({ error: 'rate_limited' }, 429)
    uploading.add(accountId)
    try {
      const picture = await readAtMost(context.req.raw.body, maximumPictureBytes)
      if (!picture) return refuse('too_large')
      const upload = context.req.query('upload')
      const added = await photos.add(
        accountId,
        picture,
        uploadName.test(upload ?? '') ? upload : undefined,
      )
      return typeof added === 'string' ? refuse(added) : context.json(added, 201)
    } finally {
      uploading.delete(accountId)
    }
  })

  const open = (size: PhotoSize) => async (context: Context<E>) => {
    const accountId = context.get('userId')
    if (!reads.take(accountId, now())) return context.json({ error: 'rate_limited' }, 429)
    const file = await photos.open(accountId, context.req.param('id') ?? '', size)
    if (!file) return context.json({ error: 'not_found' }, 404)
    if (file === 'photos_unavailable') return context.json({ error: file }, 503)
    keepNoCopy(context)
    context.header('Content-Type', file.contentType)
    context.header('X-Content-Type-Options', 'nosniff')
    return context.body(new Uint8Array(file.bytes))
  }
  app.get(`${photosPath}/:id`, open('photo'))
  app.get(`${photosPath}/:id/thumbnail`, open('thumbnail'))

  app.put(`${photosPath}/:id/focus`, async (context) => {
    const body: unknown = await context.req.json().catch(() => undefined)
    if (typeof body !== 'object' || body === null || !('x' in body) || !('y' in body)) {
      return context.json({ error: 'invalid' }, 422)
    }
    const { x, y } = body
    if (typeof x !== 'number' || typeof y !== 'number') {
      return context.json({ error: 'invalid' }, 422)
    }
    const isSet = photos.setFocus(context.get('userId'), context.req.param('id'), { x, y })
    if (isSet === 'invalid') return context.json({ error: isSet }, 422)
    return isSet ? context.json({ focus: { x, y } }) : context.json({ error: 'not_found' }, 404)
  })

  app.delete(`${photosPath}/:id`, async (context) => {
    const isRemoved = await photos.remove(context.get('userId'), context.req.param('id'))
    return isRemoved ? context.body(null, 204) : context.json({ error: 'not_found' }, 404)
  })
}

/** Undefined once there is more than that, whatever the request said its length was. */
async function readAtMost(
  body: ReadableStream<Uint8Array> | null,
  maximumBytes: number,
): Promise<Uint8Array | undefined> {
  const chunks: Uint8Array[] = []
  let length = 0
  // Leaving the loop also cancels the rest.
  for await (const chunk of body ?? []) {
    length += chunk.length
    if (length > maximumBytes) return undefined
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, length)
}
