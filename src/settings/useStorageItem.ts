import { useCallback, useEffect, useRef, useState } from 'preact/hooks'

import { NewerVersionError } from '@/storage/guard'
import { createWriteQueue, type SaveResult, type WriteQueue } from '@/storage/writeQueue'

/** The part of WXT's storage item this hook needs (also easy to fake in tests). */
export type StorageItemLike<T> = {
  fallback: T
  getValue: () => Promise<T>
  /**
   * The stored value, and whether a newer version of the page wrote it (see storage/guard). An
   * item that cannot be newer need not have one.
   */
  read?: () => Promise<{ newer: boolean; value: T }>
  setValue: (value: T) => Promise<void>
  /** `newer` is true when a newer version wrote the value. */
  watch: (callback: (value: T | null, newer?: boolean) => void) => () => void
}

/**
 * Calls `then` with what is stored. It is the stored value's own promise that `then` hangs on,
 * with no hop in between: a change that lands in the same tick as the read has to beat it
 * (see the test "keeps a change that lands before the first read resolves").
 */
const whenRead = <T, R>(
  item: StorageItemLike<T>,
  then: (stored: { newer: boolean; value: T }) => R,
): Promise<R> => {
  try {
    return item.read
      ? item.read().then(then)
      : item.getValue().then((value) => then({ newer: false, value }))
  } catch (error) {
    return Promise.reject(error)
  }
}

const sameStoredValue = (left: unknown, right: unknown) => {
  if (Object.is(left, right)) return true
  try {
    return JSON.stringify(left) === JSON.stringify(right)
  } catch {
    return false
  }
}

/** What to do about a save, besides showing the new value at once. */
export type StorageItemOptions = {
  /** Storage refused the change. The stored value is being put back, unless a newer change is on its way. */
  onRejected?: () => void
  /** The change was written. A change replaced by a newer one while it waited is not reported. */
  onSaved?: () => void
}

/**
 * Saves what `work` makes of the latest value. `work` may give back the value it was given, and
 * then nothing is saved.
 */
export type ChangeItem<T> = (work: (latest: T) => T) => Promise<void>

/** Per-item save state shared by every hook, including the latest save and watch reconciliation. */
type Saves<T> = {
  latest: number
  latestValue: T
  /** Recent earlier writes can still echo after their promises resolve. */
  lateWriteValues: T[]
  /** `newer`, when given, is what storage says about who wrote the value (see `readOnly`). */
  listeners: Set<(value: T, newer?: boolean) => void>
  pending: number
  pendingWatchValue: { revision: number; value: T } | null
  pendingWrites: T[]
  queue: WriteQueue<T>
  /** The last save storage has answered, as `latest` numbered it. Until it is `latest`, one is on its way. */
  settled: number
  watchRevision: number
}

const saves = new WeakMap<object, Saves<unknown>>()
const savesFor = <T>(item: StorageItemLike<T>): Saves<T> => {
  let entry = saves.get(item) as Saves<T> | undefined
  if (!entry) {
    entry = {
      latest: 0,
      latestValue: item.fallback,
      lateWriteValues: [],
      listeners: new Set(),
      pending: 0,
      pendingWatchValue: null,
      pendingWrites: [],
      // A newer version's value is refused, which is not a failure to save: see `readOnly`.
      queue: createWriteQueue(
        (value: T) => item.setValue(value),
        (error) => error instanceof NewerVersionError,
      ),
      settled: 0,
      watchRevision: 0,
    }
    saves.set(item, entry as unknown as Saves<unknown>)
  }
  return entry
}

/**
 * Read and write a storage item. Starts from the item's fallback, then swaps in the stored
 * value, and watches for changes so other open tabs (and other synced devices) stay current.
 *
 * The third element says whether the stored value has arrived. Anything that would act on a
 * setting — rather than just render it — must wait for that, or it acts on the fallback.
 *
 * The fourth element is true while a newer version of the page wrote what is stored. Nothing is
 * saved then: `update` does nothing, as the page is read-only (see storage/guard).
 *
 * `update` shows the new value at once, then saves it, one write at a time with only the latest
 * change waiting behind one in flight. While any save from this page is pending, ordinary watch
 * events show the latest change instead of an older write's echo; a newer-version event still
 * takes precedence and makes the page read-only. Once saves settle, the shown value follows the
 * last successful write or the stored value after a rejection. A write that never settles keeps
 * other tabs' changes hidden for this item until it settles. If the browser rejects the write,
 * the value it still holds is put back and `onRejected` is called (first, before that value has
 * been read). If the write is refused because a newer version has arrived since the page last
 * read, that is no failure to save: the page goes read-only, the newer value is put back, and
 * `onRejected` is not called. Echo markers retain at most eight recent values, including the
 * previous burst's last value. A real external change equal to a marker costs one reread before it
 * shows.
 *
 * The fifth element, `change`, is for a change made away from what is shown (after waiting for
 * something, say): never read the item and `update` from that, as the read misses a save still on
 * its way. It works from the latest value: the one being saved while a save from this page is
 * on its way, otherwise what is stored now, which another tab may have changed. If storage cannot be
 * read, nothing is saved and `onRejected` is called.
 */
export function useStorageItem<T>(
  item: StorageItemLike<T>,
  options: StorageItemOptions = {},
): [
  T,
  (value: T) => Promise<SaveResult>,
  loaded: boolean,
  readOnly: boolean,
  change: ChangeItem<T>,
] {
  const [value, setValue] = useState<T>(item.fallback)
  const [loaded, setLoaded] = useState(false)
  const [readOnly, setReadOnly] = useState(false)
  // What `update` goes by when it is called: the latest render's.
  const readOnlyNow = useRef(readOnly)
  readOnlyNow.current = readOnly

  useEffect(() => {
    let active = true
    const entry = savesFor(item)
    const listen = (next: T, newer?: boolean) => {
      setValue(next)
      if (newer !== undefined) setReadOnly(newer)
    }
    entry.listeners.add(listen)
    // A change can land before the first read resolves; the read is older, so it loses.
    let changed = false
    const arrived = (stored: { newer: boolean; value: T }) => {
      if (!active) return
      if (!changed) {
        setValue(stored.value)
        setReadOnly(stored.newer)
      }
      setLoaded(true)
    }
    void whenRead(item, arrived)
    const unwatch = item.watch((next, newer) => {
      const watched = next ?? item.fallback
      const isNewer = next !== null && newer === true
      if (!isNewer && entry.lateWriteValues.some((write) => sameStoredValue(write, watched))) {
        if (entry.pending > 0) {
          // A previous burst's echo must not become the fallback if this burst's reread fails.
          changed = true
          entry.watchRevision += 1
          return
        }
        // Chrome can deliver this tab's older write echo after its promise resolved. An
        // external writer storing the same value is indistinguishable here, so reread storage
        // to tell whether it really replaced our latest value.
        changed = true
        const revision = ++entry.watchRevision
        const latest = entry.latest
        void whenRead(item, (stored) => {
          if (entry.pending !== 0 || entry.latest !== latest || entry.watchRevision !== revision) {
            return
          }
          entry.latestValue = stored.value
          entry.listeners.forEach((listen) => listen(stored.value, stored.newer))
        }).catch(() => {
          if (entry.pending === 0 && entry.latest === latest && entry.watchRevision === revision) {
            entry.latestValue = watched
            entry.listeners.forEach((listen) => listen(watched))
          }
        })
        return
      }
      changed = true
      entry.watchRevision += 1
      if (isNewer) {
        entry.latestValue = next ?? item.fallback
        entry.pendingWatchValue = null
      } else if (entry.pending > 0) {
        if (!entry.pendingWrites.some((write) => sameStoredValue(write, watched))) {
          entry.pendingWatchValue = { revision: entry.watchRevision, value: watched }
        }
      }
      setValue(!isNewer && entry.pending > 0 ? entry.latestValue : (next ?? item.fallback))
      // An ordinary echo from a pending save cannot establish that a newer stored value is
      // gone. Keep the newer-version signal until an ordinary event arrives after saves settle.
      if (isNewer || entry.pending === 0) setReadOnly(isNewer)
    })
    return () => {
      active = false
      unwatch()
      entry.listeners.delete(listen)
    }
  }, [item])

  // Read when a save ends, not when it starts, so the latest callbacks answer it.
  const handlers = useRef(options)
  handlers.current = options
  const update = useCallback(
    (next: T): Promise<SaveResult> => {
      if (readOnlyNow.current) return Promise.resolve('refused')
      const entry = savesFor(item)
      // Counts changes to the item from every hook, so a rejection can tell whether a newer one
      // has since taken over.
      const mine = ++entry.latest
      if (entry.pending === 0) {
        entry.lateWriteValues = [...entry.lateWriteValues, entry.latestValue].slice(-8)
        entry.pendingWrites = []
        entry.pendingWatchValue = null
      }
      entry.latestValue = next
      entry.pendingWrites.push(next)
      entry.pending += 1
      setValue(next)
      return entry.queue
        .save(next)
        .then(async (result) => {
          if (result !== 'superseded') entry.settled = mine
          if (result === 'saved') handlers.current.onSaved?.()
          if (result === 'refused') setReadOnly(true)
          if (result !== 'rejected' && result !== 'refused') return result
          // Before reading anything back, so a newer change that is saved meanwhile is heard of
          // after this rejection, not before it.
          if (result === 'rejected') handlers.current.onRejected?.()
          // Put back what the browser still holds, unless a newer change has taken over: that one
          // is on its way to storage, and puts itself back if it fails too.
          try {
            await whenRead(item, (stored) => {
              if (entry.latest === mine) {
                entry.latestValue = stored.value
                entry.listeners.forEach((listen) => listen(stored.value))
              }
            })
          } catch {
            // Nothing to put back from: leave what is shown.
          }
          return result
        })
        .finally(() => {
          entry.pending -= 1
          if (entry.pending === 0) {
            const lastWrite = entry.pendingWrites.at(-1)
            entry.lateWriteValues = [
              ...entry.lateWriteValues,
              ...entry.pendingWrites.filter(
                (write) => lastWrite === undefined || !sameStoredValue(write, lastWrite),
              ),
            ].slice(-8)
            entry.pendingWrites = []
            const latest = entry.latest
            const revision = entry.watchRevision
            const pendingWatchValue = entry.pendingWatchValue
            void whenRead(item, (stored) => {
              // A newer update bumps `latest` as it starts, so this also covers one still pending.
              if (entry.latest !== latest || entry.watchRevision !== revision) return
              entry.latestValue = stored.value
              entry.pendingWatchValue = null
              entry.listeners.forEach((listen) => listen(stored.value, stored.newer))
            }).catch(() => {
              // If storage cannot be reread, keep the last external value seen during a save.
              if (
                entry.latest === latest &&
                entry.watchRevision === revision &&
                pendingWatchValue
              ) {
                entry.latestValue = pendingWatchValue.value
                entry.pendingWatchValue = null
                entry.listeners.forEach((listen) => listen(pendingWatchValue.value))
              }
            })
          }
        })
    },
    [item],
  )

  const change = useCallback<ChangeItem<T>>(
    async (work) => {
      const entry = savesFor(item)
      // Not `pending`, which also counts a refused save while it is being put back.
      const onItsWay = () => entry.settled !== entry.latest
      // `update` queues its value before it returns, so nothing comes between `work` and the queue.
      const save = (latest: T) => {
        const next = work(latest)
        if (!Object.is(next, latest)) void update(next)
      }
      for (;;) {
        if (readOnlyNow.current) return
        if (onItsWay()) return save(entry.latestValue)
        const { latest, watchRevision } = entry
        let stored: { newer: boolean; value: T }
        try {
          stored = await whenRead(item, (read) => read)
        } catch {
          if (onItsWay()) continue
          handlers.current.onRejected?.()
          return
        }
        // A save that started, or a change that arrived, during the read may have made it old.
        if (entry.latest !== latest || entry.watchRevision !== watchRevision) continue
        if (!stored.newer) return save(stored.value)
        // A read that began before this one is older, so it loses.
        entry.watchRevision += 1
        entry.latestValue = stored.value
        entry.listeners.forEach((listen) => listen(stored.value, true))
        return
      }
    },
    [item, update],
  )

  return [value, update, loaded, readOnly, change]
}
