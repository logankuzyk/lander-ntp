import type { ItemStorage } from '@/storage/guard'

type Listener = (key: string, value: unknown) => void

/** One storage area of a browser. It keeps JSON, as the browsers do, and tells every tab of a change. */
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

  watch(listener: Listener): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }
}

/**
 * What the extension uses of WXT's storage, for one browser: a second one cannot be had from WXT, as
 * its storage is the browser's own. Browsers signed in to one browser sync share a `sync` area.
 */
export function fakeStorage(sync = new FakeArea()) {
  const areas: Record<string, FakeArea> = { local: new FakeArea(), sync }
  const at = (key: string) => {
    const [area, ...name] = key.split(':')
    return { area: areas[area!]!, name: name.join(':') }
  }
  const getItem = async (key: string) => at(key).area.get(at(key).name)
  const setItem = async (key: string, value: unknown) => at(key).area.set(at(key).name, value)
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
  return { defineItem, getItem, setItem, watch } as ItemStorage & { setItem: typeof setItem }
}
