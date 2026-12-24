import * as v from 'valibot'
import { storage } from 'wxt/utils/storage'

import type { AccountClient, Session } from '@/account/account'
import { sameSession } from '@/account/session'
import { exclusively, type ItemStorage } from '@/storage/guard'

import { clearPhotoCaches } from './cache'

// What it does not know it keeps, for a later version that does.
const OwnPhotoSchema = v.looseObject({
  bytes: v.number(),
  created: v.string(),
  /** The point to keep in view, in percent. */
  focus: v.object({ x: v.number(), y: v.number() }),
  height: v.number(),
  id: v.pipe(v.string(), v.minLength(1)),
  /** The name this or another device gave its upload. */
  upload: v.optional(v.string()),
  width: v.number(),
})

/** A photo the person uploaded, as the server lists it. */
export type OwnPhoto = v.InferOutput<typeof OwnPhotoSchema>

const PhotoListSchema = v.looseObject({ photos: v.array(OwnPhotoSchema) })

const KeptPhotosSchema = v.object({
  email: v.string(),
  /** The server's tag of this list, or null once this browser has changed it. */
  etag: v.nullable(v.string()),
  /** The oldest first, with those of `removing`. */
  photos: v.array(OwnPhotoSchema),
  /** Epoch ms at which the server last said what the list is. */
  readAt: v.optional(v.number()),
  /** Photos that were deleted, and since when, whose Undo has not passed. No tab shows them. */
  removing: v.array(v.object({ at: v.number(), id: v.string() })),
  /** Goes up with each change this browser makes, so that a list read before it is told apart. */
  rev: v.number(),
  /** The photos this browser showed most recently, the latest first. Their files are kept. */
  shown: v.optional(v.array(v.string())),
})

/** The account's own photos as this browser last knew them. */
export type KeptPhotos = v.InferOutput<typeof KeptPhotosSchema>

const parse = <T>(schema: v.GenericSchema<unknown, T>, value: unknown): T | null => {
  const parsed = v.safeParse(schema, value)
  return parsed.success ? parsed.output : null
}

export const parsePhoto = (value: unknown) => parse(OwnPhotoSchema, value)
export const parsePhotoList = (value: unknown) => parse(PhotoListSchema, value)?.photos ?? null

const KEY = 'local:ownPhotos'

/** Local to this browser, never synced, and shared by its tabs. */
export function createOwnPhotosStorage(store: ItemStorage = storage) {
  const item = store.defineItem<unknown>(KEY, { fallback: null })
  const read = async (email: string): Promise<KeptPhotos | null> => {
    const kept = parse(KeptPhotosSchema, await item.getValue())
    return kept?.email === email ? kept : null
  }
  return {
    /**
     * Writes what `update` makes of the list, with no other tab's change in between. Says whether it
     * did: not when `update` gives null, nor when the account is no longer the same.
     */
    change: (
      account: AccountClient,
      session: Session,
      update: (kept: KeptPhotos | null) => KeptPhotos | null,
    ): Promise<boolean> =>
      exclusively(KEY, async () => {
        const next = update(await read(session.email))
        if (!next || !sameSession(await account.session(), session)) return false
        await item.setValue(next)
        if (sameSession(await account.session(), session)) return true
        // Signed out as it was written, and that had cleared it before.
        if (await read(session.email)) await item.removeValue()
        return false
      }),
    /** The list and every file. */
    clear: async () => {
      await item.removeValue()
      await clearPhotoCaches()
    },
    read,
    watch: (callback: () => void) => item.watch(callback),
  }
}
