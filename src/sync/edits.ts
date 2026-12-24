import { storage } from 'wxt/utils/storage'

import { exclusively, type ItemStorage } from '@/storage/guard'

import { content, syncedShapes } from './shapes'

/** The server remembers no more than this of what an edit replaced. */
const REPLACED_LIMIT = 50

/**
 * A save a person made on this browser, kept until the server has taken it. It is what tells their
 * edit from a value browser sync brought, which may be old. One edit has one id however often it is
 * sent, so the server can tell that it has had it.
 */
export type Edit = {
  at: number
  /** The account's revision this browser had last heard of when the edit was made. */
  base?: number
  /** The content that was saved. The record says nothing of any other value. */
  content: string
  email: string
  id: string
  /**
   * Hashes of what was here for a moment and was saved over before the server had it. Browser sync
   * may have taken one to another device, which would send it as if it were new.
   */
  replaced: string[]
  v: 1
}

/** The hash the server knows a content by. */
export async function contentHash(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

type Save = {
  /** What the save replaced; undefined when nothing was stored. */
  before: unknown
  email: string
  known: string | undefined
  now: number
  saved: unknown
  seen: number | undefined
}

/** The unsent edits of this browser, one at most for each item. Kept on this device, never synced. */
export function createEdits(store: ItemStorage = storage) {
  const itemOf = (name: string) =>
    store.defineItem<Edit | null>(`local:sync-edit:${name}`, { fallback: null })
  const get = async (name: string, email: string) => {
    const edit = await itemOf(name).getValue()
    return edit?.email === email ? edit : undefined
  }
  const newEdit = ({ email, now, saved, seen }: Omit<Save, 'before' | 'known'>): Edit => ({
    at: now,
    base: seen,
    content: content(saved),
    email,
    id: crypto.randomUUID(),
    replaced: [],
    v: 1,
  })

  return {
    clear: () =>
      Promise.all(Object.keys(syncedShapes).map((name) => itemOf(name).removeValue())).then(
        () => {},
      ),
    /** Forgets an edit, if it is still that one. */
    drop: (name: string, { id }: Pick<Edit, 'id'>) =>
      exclusively(`sync:${name}`, async () => {
        if ((await itemOf(name).getValue())?.id === id) await itemOf(name).removeValue()
      }),
    get,
    /** What is stored is kept by a person's choice, which counts as an edit of theirs. */
    keep: (name: string, save: Omit<Save, 'before' | 'known'>) =>
      exclusively(`sync:${name}`, async () => {
        const stored = await store.getItem<unknown>(`sync:${name}`)
        if (content(stored) === content(save.saved)) await itemOf(name).setValue(newEdit(save))
      }),
    /** Records a save of the page's own. Called as part of it, before the next save of the item. */
    record: async (name: string, save: Save) => {
      const last = await get(name, save.email)
      const before = save.before == null ? save.known : content(save.before)
      const edit = newEdit(save)
      if (last) edit.replaced = last.replaced
      if (before !== undefined && before !== save.known) {
        edit.replaced = [...edit.replaced, await contentHash(before)]
      }
      const own = await contentHash(edit.content)
      edit.replaced = [...new Set(edit.replaced)]
        .filter((hash) => hash !== own)
        .slice(-REPLACED_LIMIT)
      await itemOf(name).setValue(edit)
    },
  }
}
