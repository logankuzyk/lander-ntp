import type { ItemStorage } from '@/storage/guard'

type Listener = (key: string, value: unknown) => void

/** One storage area of one browser. It keeps JSON, as the browsers do, and tells its tabs of a change. */
export class FakeArea {
  #listeners = new Set<Listener>()
  #values = new Map<string, string>()

  get(key: string): unknown {
    const stored = this.#values.get(key)
    return stored === undefined ? null : JSON.parse(stored)
  }

  set(key: string, value: unknown): void {
    const next = value == null ? undefined : JSON.stringify(value)
    if (next === this.#values.get(key)) return
    if (next === undefined) this.#values.delete(key)
    else this.#values.set(key, next)
    for (const listener of this.#listeners) listener(key, this.get(key))
  }

  snapshot(): Record<string, unknown> {
    return Object.fromEntries([...this.#values.keys()].map((key) => [key, this.get(key)]))
  }

  watch(listener: Listener): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }
}

type Write = { at: number; from: SyncedArea; key: string; value: unknown }

/**
 * Browser sync between some browsers. Each has its own copy, and gets the others' writes only when
 * the test delivers them: late, and one at a time if need be. The last write wins, so a browser never
 * goes back to a value from before its own.
 */
export class FakeBrowserSync {
  #writes: Write[] = []

  after(delivered: number): Write[] {
    return this.#writes.slice(delivered)
  }

  join(): SyncedArea {
    return new SyncedArea(this)
  }

  /** Hands on a browser's write. */
  record(from: SyncedArea, key: string, value: unknown): number {
    const at = this.#writes.length + 1
    this.#writes.push({ at, from, key, value })
    return at
  }
}

/** One browser's copy of what browser sync carries. */
export class SyncedArea extends FakeArea {
  #delivered = 0
  /** When what is stored under a key was written, by whichever browser. */
  #writtenAt = new Map<string, number>()

  constructor(private readonly browserSync: FakeBrowserSync) {
    super()
  }

  /** Delivers the next `count` writes of any browser, or all there are. Says whether any changed this. */
  deliver(count = Infinity): boolean {
    let hasChanged = false
    for (const { at, from, key, value } of this.browserSync
      .after(this.#delivered)
      .slice(0, count)) {
      this.#delivered = at
      if (from === this || at < (this.#writtenAt.get(key) ?? 0)) continue
      this.#writtenAt.set(key, at)
      super.set(key, value)
      hasChanged = true
    }
    return hasChanged
  }

  /**
   * Brings an older value over this browser's own write, which is then never handed on: what Chrome
   * does when it downloads a value before it has uploaded one.
   */
  override(key: string, value: unknown): void {
    super.set(key, value)
  }

  /** A write of this browser's own. */
  override set(key: string, value: unknown): void {
    this.#writtenAt.set(key, this.browserSync.record(this, key, value))
    super.set(key, value)
  }
}

/**
 * What the extension uses of WXT's storage, for one browser: a second one cannot be had from WXT, as
 * its storage is the browser's own.
 */
export function fakeStorage(sync: FakeArea = new FakeArea()) {
  const areas: Record<string, FakeArea> = { local: new FakeArea(), sync }
  const at = (key: string) => {
    const [area, ...name] = key.split(':')
    return { area: areas[area!]!, name: name.join(':') }
  }
  const getItem = async (key: string) => at(key).area.get(at(key).name)
  const setItem = async (key: string, value: unknown) => at(key).area.set(at(key).name, value)
  const snapshot = async (area: string) => areas[area]!.snapshot()
  const watch = (key: string, callback: (value: unknown) => void) =>
    at(key).area.watch((name, value) => {
      if (name === at(key).name) callback(value)
    })
  const defineItem = (key: string, { fallback = null }: { fallback?: unknown } = {}) => ({
    getValue: async () => (await getItem(key)) ?? fallback,
    removeValue: () => setItem(key, null),
    setValue: (value: unknown) => setItem(key, value),
    watch: (callback: (value: unknown) => void) =>
      watch(key, (value) => callback(value ?? fallback)),
  })
  return { defineItem, getItem, setItem, snapshot, watch } as ItemStorage & {
    setItem: typeof setItem
  }
}
