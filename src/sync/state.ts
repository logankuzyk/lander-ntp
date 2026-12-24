import { storage } from 'wxt/utils/storage'

import type { ItemStorage } from '@/storage/guard'

/** What this browser remembers of its account's items. Kept on this device, never synced. */
export type SyncRecord = {
  /** When the server was last asked for changes, whether or not it answered. */
  checkedAt?: number
  email: string
  /** The content of each item when it was last known to be on the server, by name. */
  known: Record<string, string>
  lastSyncedAt?: number
  /** Content the server would not take, by name. It is not sent again until it changes. */
  refused: Record<string, string | undefined>
  /** The server's revision that `known` is up to date with. */
  rev?: number
  v: 1
}

/** Whether the first sign-in to an account has been settled, or waits for an answer. */
type SyncChoiceRecord = { email: string; state: 'complete' | 'needs-choice'; v: 1 }

/** The stored state of the account sync, for one account at a time. */
export function createSyncState(store: ItemStorage = storage) {
  const recordItem = store.defineItem<SyncRecord | null>('local:sync', { fallback: null })
  const choiceItem = store.defineItem<SyncChoiceRecord | null>('local:sync-choice', {
    fallback: null,
  })
  const clear = async () => {
    await recordItem.removeValue()
    await choiceItem.removeValue()
  }

  return {
    clear,
    /** What is stored for an account; for any other it is as if nothing were. */
    read: async (email: string) => {
      const [record, choice] = await Promise.all([recordItem.getValue(), choiceItem.getValue()])
      return {
        choice: choice?.email === email ? choice.state : null,
        record: record?.email === email ? record : { email, known: {}, refused: {}, v: 1 as const },
      }
    },
    saveChoice: (email: string, state: SyncChoiceRecord['state']) =>
      choiceItem.setValue({ email, state, v: 1 }),
    saveRecord: (record: SyncRecord) => recordItem.setValue(record),
    /**
     * Someone is signing in. Another account starts from nothing. The same one goes on from what is
     * known, but reads in full: the account may have been deleted and made again since, and its
     * revisions started over.
     */
    startFor: async (email: string) => {
      const [record, choice] = await Promise.all([recordItem.getValue(), choiceItem.getValue()])
      if ((record && record.email !== email) || (choice && choice.email !== email)) return clear()
      if (record) await recordItem.setValue({ ...record, checkedAt: undefined, rev: undefined })
    },
    watch: (callback: () => void) => {
      const unwatchRecord = recordItem.watch(callback)
      const unwatchChoice = choiceItem.watch(callback)
      return () => {
        unwatchRecord()
        unwatchChoice()
      }
    },
  }
}
