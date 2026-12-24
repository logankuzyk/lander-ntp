import { storage } from 'wxt/utils/storage'

import type { ItemStorage } from '@/storage/guard'

import { createEdits } from './edits'

/** What this browser remembers of its account's items. Kept on this device, never synced. */
export type SyncRecord = {
  /** The content of the account's Layout while it is being taken here, for its icons' sake. */
  arriving?: string
  /** When the server was last asked for changes, whether or not it answered. */
  checkedAt?: number
  email: string
  /** The icons stored here for the Layout that is arriving. The account still has each of them. */
  fetched?: string[]
  /** Whether the server answered when it was last asked. */
  hasAnswered?: boolean
  /**
   * Set at a sign-in to the same account as before, until what was changed here while signed out,
   * of which there is no record, has been looked at.
   */
  hasReturned?: boolean
  /** The ids of the icons the account has. Not there for a server that keeps none. */
  icons?: string[]
  /** The content of each item when it was last known to be on the server, by name. */
  known: Record<string, string>
  lastSyncedAt?: number
  /**
   * The icons named by the Layout that the account's took the place of here, for as long as that one
   * is unchanged. They may go before their day is over, where the browser has no room for its own.
   */
  leaving?: string[]
  /** The items this server does not keep, by name. */
  notKept?: string[]
  /** Content the server would not take, by name. It is not sent again until it changes. */
  refused: Record<string, string | undefined>
  /**
   * The icons the server would not take, by id, with a hash of how things were. They are sent again
   * once that is different: another Layout may have made room, or an icon that went.
   */
  refusedIcons?: Record<string, string>
  /** The latest revision the server has named in any answer. */
  seen?: number
  /** The server's tag of the revision that `known` is up to date with. */
  tag?: string
  /** When a first sign-in took the account's page without a question. */
  tookAt?: number
  /**
   * When this browser wrote what is `known` of an item, by name and by the server's clock, for as long
   * as browser sync is not sure to have it. `heard` is for what was never stored here. An item is
   * taken out once `known` has been seen in place for long enough, or came by browser sync.
   */
  uncommitted?: Record<string, 'heard' | number | undefined>
  v: 1
  /** Hashes of what was both here and on the account before `known`, the last 50 by name. */
  was?: Record<string, string[]>
}

/** Whether the first sign-in to an account has been settled, or waits for an answer. */
type SyncChoiceRecord = { email: string; state: 'complete' | 'needs-choice'; v: 1 }

/**
 * The account's Layouts that this browser's may give way to: the one last known, and one on its way.
 * They stay known while signed out, as the next sign-in may be to the same account.
 */
export async function accountLayouts(store: ItemStorage): Promise<string[]> {
  const record = await store.getItem<SyncRecord>('local:sync')
  return [record?.known.layout, record?.arriving].filter((layout) => layout !== undefined)
}

/** The stored state of the account sync, for one account at a time. */
export function createSyncState(store: ItemStorage = storage) {
  const recordItem = store.defineItem<SyncRecord | null>('local:sync', { fallback: null })
  const choiceItem = store.defineItem<SyncChoiceRecord | null>('local:sync-choice', {
    fallback: null,
  })
  const edits = createEdits(store)
  const clear = async () => {
    await recordItem.removeValue()
    await choiceItem.removeValue()
    await edits.clear()
  }

  return {
    clear,
    edits,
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
     * known, once what was changed here meanwhile has been looked at.
     */
    startFor: async (email: string) => {
      const [record, choice] = await Promise.all([recordItem.getValue(), choiceItem.getValue()])
      if ((record && record.email !== email) || (choice && choice.email !== email)) return clear()
      if (record) {
        await recordItem.setValue({
          ...record,
          checkedAt: undefined,
          hasReturned: record.hasReturned || choice?.state === 'complete',
          seen: undefined,
          tag: undefined,
        })
      }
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
