import { act, render, waitFor } from '@testing-library/preact'
import { describe, expect, it, vi } from 'vitest'

import type { SaveResult } from '@/storage/writeQueue'

import { type StorageItemLike, type StorageItemOptions, useStorageItem } from './useStorageItem'

/** A number in storage whose writes (and, when asked, reads) the test settles by hand. */
function fakeItem(stored = 0, echo: 'immediate' | 'late' = 'immediate') {
  const written: number[] = []
  const settlers: {
    reject: (reason: Error) => void
    resolve: () => void
    resolveQuietly: () => void
  }[] = []
  const watchers = new Set<(value: number | null, newer?: boolean) => void>()
  const lateEchoes: number[] = []
  let reads: 'fail' | 'open' = 'open'
  let heldRead: { promise: Promise<number>; resolve: (value: number) => void } | null = null
  let heldReadStarted = false
  const item: StorageItemLike<number> = {
    fallback: 0,
    getValue: () => {
      if (reads === 'fail') throw new Error('cannot read')
      if (heldRead) {
        const read = heldRead
        heldRead = null
        heldReadStarted = true
        return read.promise
      }
      return Promise.resolve(stored)
    },
    setValue: (value) => {
      written.push(value)
      return new Promise<void>((resolve, reject) =>
        settlers.push({
          reject,
          resolve: () => {
            stored = value
            if (echo === 'late') lateEchoes.push(value)
            else watchers.forEach((notify) => notify(value))
            resolve()
          },
          resolveQuietly: resolve,
        }),
      )
    },
    watch: (callback) => {
      watchers.add(callback)
      return () => watchers.delete(callback)
    },
  }
  return {
    /** Writes `value` to storage as an accepted save would, and tells everything watching. */
    arriveNewer: (value: number) => {
      stored = value
      watchers.forEach((notify) => notify(value, true))
    },
    commit: (value: number) => {
      stored = value
      watchers.forEach((notify) => notify(value))
    },
    deliverEcho: (index: number) => {
      const value = lateEchoes[index]
      if (value === undefined) return
      watchers.forEach((notify) => notify(value))
    },
    /** From now on, reads throw. */
    failReads: () => (reads = 'fail'),
    heldReadStarted: () => heldReadStarted,
    /** From now on, reads wait until `release()`. */
    holdReads: () => {
      heldReadStarted = false
      let resolveRead = (_value: number) => {}
      let rejectRead = (_error: Error) => {}
      const promise = new Promise<number>((resolve, reject) => {
        resolveRead = resolve
        rejectRead = reject
      })
      heldRead = { promise, resolve: resolveRead }
      Object.assign(resolveRead, { reject: rejectRead })
      return resolveRead as typeof resolveRead & { reject: (error: Error) => void }
    },
    item,
    settlers,
    /** What storage holds, as a rejected write leaves it (nothing is told). */
    store: (value: number) => (stored = value),
    written,
  }
}

/** Shows the value, and hands the test its `update`. */
function mount(item: StorageItemLike<number>, handlers?: StorageItemOptions) {
  const api = {
    change: (_: (latest: number) => number) => {},
    update: (_: number) => {},
  }
  function Counter({ options }: { options?: StorageItemOptions }) {
    const [value, update, loaded, , change] = useStorageItem(item, options)
    api.change = change
    api.update = update
    return <output>{loaded ? String(value) : 'loading'}</output>
  }
  const { container, rerender } = render(<Counter options={handlers} />)
  return {
    change: (work: (latest: number) => number) =>
      act(() => {
        void api.change(work)
      }),
    /** The same hook again with other handlers, as `App` does on each render. */
    rerender: (next: StorageItemOptions) => rerender(<Counter options={next} />),
    shown: () => container.querySelector('output')?.textContent,
    update: (value: number) =>
      act(() => {
        void api.update(value)
      }),
  }
}

/** Lets anything already on its way arrive. */
const tick = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))

describe('useStorageItem, saving', () => {
  it("doesn't jump back when separate writes echo out of order", async () => {
    const { deliverEcho, item, settlers } = fakeItem(0, 'late')
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    page.update(1)
    await act(async () => settlers[0]?.resolve())
    await waitFor(() => expect(page.shown()).toBe('1'))
    page.update(2)
    await act(async () => settlers[1]?.resolve())
    await waitFor(() => expect(page.shown()).toBe('2'))

    act(() => deliverEcho(1))
    await tick()
    act(() => deliverEcho(0))
    await tick()

    expect(page.shown()).toBe('2')
  })

  it("doesn't show a superseded write's late echo after the last save settles", async () => {
    const { deliverEcho, item, settlers, written } = fakeItem(0, 'late')
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    page.update(1)
    page.update(2)
    await act(async () => settlers[0]?.resolve())
    await waitFor(() => expect(written).toEqual([1, 2]))
    await act(async () => settlers[1]?.resolve())
    await waitFor(() => expect(page.shown()).toBe('2'))

    act(() => deliverEcho(0))
    await tick()
    expect(page.shown()).toBe('2')
    act(() => deliverEcho(1))
    await tick()
    expect(page.shown()).toBe('2')
  })

  it("doesn't show an older late echo when the latest write's echo arrived first", async () => {
    const { deliverEcho, item, settlers } = fakeItem(0, 'late')
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    page.update(1)
    page.update(2)
    await act(async () => settlers[0]?.resolve())
    await act(async () => settlers[1]?.resolve())
    await waitFor(() => expect(page.shown()).toBe('2'))

    act(() => deliverEcho(1))
    await tick()
    expect(page.shown()).toBe('2')
    act(() => deliverEcho(0))
    await tick()
    expect(page.shown()).toBe('2')
  })

  it('shows a real change matching a marker when its reread fails', async () => {
    const { commit, failReads, item, settlers } = fakeItem()
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    page.update(1)
    page.update(2)
    await act(async () => settlers[0]?.resolve())
    await act(async () => settlers[1]?.resolve())
    await waitFor(() => expect(page.shown()).toBe('2'))

    failReads()
    act(() => commit(1))
    await tick()

    expect(page.shown()).toBe('1')
  })

  it('does not restore a late echo after the latest save when rereading fails', async () => {
    const { deliverEcho, failReads, item, settlers } = fakeItem(0, 'late')
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    page.update(1)
    page.update(2)
    await act(async () => settlers[0]?.resolve())
    await act(async () => settlers[1]?.resolve())
    await waitFor(() => expect(page.shown()).toBe('2'))

    page.update(3)
    await waitFor(() => expect(settlers).toHaveLength(3))
    failReads()
    act(() => deliverEcho(0))
    await act(async () => settlers[2]?.resolve())
    await tick()

    expect(page.shown()).toBe('3')
  })

  it('keeps the newest external value over a held reread for a late echo', async () => {
    const { commit, deliverEcho, heldReadStarted, holdReads, item, settlers } = fakeItem(0, 'late')
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    page.update(1)
    page.update(2)
    await act(async () => settlers[0]?.resolve())
    await act(async () => settlers[1]?.resolve())
    await waitFor(() => expect(page.shown()).toBe('2'))

    const release = holdReads()
    act(() => deliverEcho(0))
    await waitFor(() => expect(heldReadStarted()).toBe(true))
    act(() => commit(8))
    act(() => release(2))
    await tick()

    expect(page.shown()).toBe('8')
  })

  it('does not restore a late echo when its failed reread belongs to an older update', async () => {
    const { deliverEcho, failReads, heldReadStarted, holdReads, item, settlers } = fakeItem(
      0,
      'late',
    )
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    page.update(1)
    page.update(2)
    await act(async () => settlers[0]?.resolve())
    await act(async () => settlers[1]?.resolve())
    await waitFor(() => expect(page.shown()).toBe('2'))

    const reject = holdReads()
    act(() => deliverEcho(0))
    await waitFor(() => expect(heldReadStarted()).toBe(true))
    page.update(3)
    await waitFor(() => expect(settlers).toHaveLength(3))
    failReads()
    await act(async () => settlers[2]?.resolve())
    act(() => reject.reject(new Error('cannot read')))
    await tick()

    expect(page.shown()).toBe('3')
  })

  it('keeps the oldest marker when more than eight writes settle separately', async () => {
    const { deliverEcho, item, settlers } = fakeItem(0, 'late')
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    for (let value = 1; value <= 8; value++) {
      page.update(value)
      await waitFor(() => expect(settlers).toHaveLength(value))
      await act(async () => settlers[value - 1]?.resolve())
      await waitFor(() => expect(page.shown()).toBe(String(value)))
    }

    act(() => deliverEcho(0))
    await tick()
    expect(page.shown()).toBe('8')
  })

  it('keeps a newer-version signal when its value matches an old write marker', async () => {
    const base = fakeItem(0)
    let storedNewer = false
    const item: StorageItemLike<number> = {
      ...base.item,
      read: async () => ({ newer: storedNewer, value: await base.item.getValue() }),
    }
    const api = { update: (_: number) => {} }
    function Counter() {
      const [value, update, , readOnly] = useStorageItem(item)
      api.update = update
      return <output data-read-only={String(readOnly)}>{value}</output>
    }
    const { container } = render(<Counter />)
    await waitFor(() => expect(container.querySelector('output')?.textContent).toBe('0'))

    act(() => api.update(1))
    await act(async () => base.settlers[0]?.resolve())
    await waitFor(() => expect(container.querySelector('output')?.textContent).toBe('1'))
    storedNewer = true
    base.failReads()
    act(() => base.arriveNewer(0))

    expect(container.querySelector('output')?.textContent).toBe('0')
    expect(container.querySelector('output')?.getAttribute('data-read-only')).toBe('true')
  })

  it('marks the initial read stale when a late echo starts its reread', async () => {
    const base = fakeItem(0, 'late')
    let releaseInitialRead = (_value: number) => {}
    const initialRead = new Promise<number>((resolve) => (releaseInitialRead = resolve))
    let firstRead = true
    const item: StorageItemLike<number> = {
      ...base.item,
      getValue: () => {
        if (firstRead) {
          firstRead = false
          return initialRead
        }
        return base.item.getValue()
      },
    }
    const page = mount(item)

    page.update(1)
    await act(async () => base.settlers[0]?.resolve())
    await waitFor(() => expect(base.written).toHaveLength(1))
    page.update(2)
    await waitFor(() => expect(base.settlers).toHaveLength(2))
    await act(async () => base.settlers[1]?.resolve())
    act(() => base.deliverEcho(0))

    act(() => releaseInitialRead(0))
    await tick()
    expect(page.shown()).toBe('2')
  })

  it('shows a real external change that matches a superseded write after rereading storage', async () => {
    const { commit, item, settlers } = fakeItem()
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    page.update(1)
    page.update(2)
    await act(async () => settlers[0]?.resolve())
    await act(async () => settlers[1]?.resolve())
    await waitFor(() => expect(page.shown()).toBe('2'))

    act(() => commit(1))
    await waitFor(() => expect(page.shown()).toBe('1'))
  })

  it('does not let a held late-echo reread replace a newer update', async () => {
    const { deliverEcho, heldReadStarted, holdReads, item, settlers } = fakeItem(0, 'late')
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    page.update(1)
    page.update(2)
    await act(async () => settlers[0]?.resolve())
    await act(async () => settlers[1]?.resolve())
    await waitFor(() => expect(page.shown()).toBe('2'))

    const release = holdReads()
    act(() => deliverEcho(0))
    await waitFor(() => expect(heldReadStarted()).toBe(true))
    page.update(3)
    await waitFor(() => expect(settlers).toHaveLength(3))
    await act(async () => settlers[2]?.resolve())
    act(() => release(2))
    await tick()

    expect(page.shown()).toBe('3')
  })

  it('sets the state at once and writes twenty quick updates as two writes, the last with the final value', async () => {
    const { item, settlers, written } = fakeItem()
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    for (let i = 1; i <= 20; i++) page.update(i)

    expect(page.shown()).toBe('20')
    expect(written).toEqual([1])

    await act(async () => settlers[0]?.resolve())
    expect(written).toEqual([1, 20])
    await act(async () => settlers[1]?.resolve())
    expect(page.shown()).toBe('20')
  })

  it("doesn't show the first write's echo over a newer change", async () => {
    const { item, settlers, written } = fakeItem()
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    page.update(1)
    page.update(2)
    await act(async () => settlers[0]?.resolve())

    expect(written).toEqual([1, 2])
    expect(page.shown()).toBe('2')

    await act(async () => settlers[1]?.resolve())
    expect(page.shown()).toBe('2')
  })

  it('shows the echo when there is no newer change', async () => {
    const { item, settlers } = fakeItem()
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    page.update(1)
    await act(async () => settlers[0]?.resolve())

    expect(page.shown()).toBe('1')
  })

  it('shows a change from another tab when no save is pending', async () => {
    const { commit, item } = fakeItem()
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    act(() => commit(8))

    expect(page.shown()).toBe('8')
  })

  it('reconciles an external change that arrives during a save after the save settles', async () => {
    const { commit, item, settlers } = fakeItem()
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    page.update(1)
    act(() => commit(8))
    expect(page.shown()).toBe('1')

    await act(async () => settlers[0]?.resolveQuietly())
    await waitFor(() => expect(page.shown()).toBe('8'))
  })

  it('keeps the last watch value when reconciliation cannot reread storage', async () => {
    const { commit, failReads, item, settlers } = fakeItem()
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    page.update(1)
    act(() => commit(8))
    failReads()
    await act(async () => settlers[0]?.resolveQuietly())
    await tick()

    expect(page.shown()).toBe('8')
  })

  it('does not replace a suppressed external change with a delayed write echo when rereading fails', async () => {
    const { commit, failReads, item, settlers } = fakeItem()
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    page.update(1)
    page.update(2)
    act(() => commit(8))
    await act(async () => settlers[0]?.resolve())
    expect(page.shown()).toBe('2')
    failReads()
    await act(async () => settlers[1]?.reject(new Error('quota')))
    await tick()

    expect(page.shown()).toBe('8')
  })

  it('keeps the latest change over a delayed echo from an earlier save', async () => {
    const { commit, item, settlers } = fakeItem()
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    page.update(1)
    page.update(2)
    await act(async () => settlers[0]?.resolve())
    expect(page.shown()).toBe('2')

    act(() => commit(1))
    expect(page.shown()).toBe('2')
  })

  it('keeps a newer update over an older reread that was already in flight', async () => {
    const { heldReadStarted, holdReads, item, settlers } = fakeItem()
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    const release = holdReads()
    page.update(1)
    await act(async () => settlers[0]?.resolve())
    await waitFor(() => expect(heldReadStarted()).toBe(true))
    page.update(2)
    expect(page.shown()).toBe('2')

    act(() => release(1))
    await tick()

    expect(page.shown()).toBe('2')
  })

  it('does not let a failed reread put back a watch value over a newer update', async () => {
    const { commit, failReads, heldReadStarted, holdReads, item, settlers, store } = fakeItem()
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    page.update(1)
    act(() => commit(8))
    const held = holdReads()
    await act(async () => settlers[0]?.resolveQuietly())
    await waitFor(() => expect(heldReadStarted()).toBe(true))

    // The newer update's own reread fails too, so only the guard keeps 8 from coming back.
    failReads()
    page.update(2)
    store(2)
    await waitFor(() => expect(settlers).toHaveLength(2))
    await act(async () => settlers[1]?.resolveQuietly())
    await tick()
    act(() => held.reject(new Error('cannot read')))
    await tick()

    expect(page.shown()).toBe('2')
  })

  it('does not let a failed reread put back a watch value over a newer watch event', async () => {
    const { arriveNewer, commit, heldReadStarted, holdReads, item, settlers } = fakeItem()
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    page.update(1)
    act(() => commit(8))
    const held = holdReads()
    await act(async () => settlers[0]?.resolveQuietly())
    await waitFor(() => expect(heldReadStarted()).toBe(true))

    act(() => arriveNewer(9))
    act(() => held.reject(new Error('cannot read')))
    await tick()

    expect(page.shown()).toBe('9')
  })

  it('does not let an older reread that lands late put back its value over a newer update', async () => {
    const { failReads, heldReadStarted, holdReads, item, settlers, store } = fakeItem()
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    const release = holdReads()
    page.update(1)
    await act(async () => settlers[0]?.resolveQuietly())
    await waitFor(() => expect(heldReadStarted()).toBe(true))

    // The newer update's own reread fails, so only the guard keeps 1 from coming back.
    failReads()
    page.update(2)
    store(2)
    await waitFor(() => expect(settlers).toHaveLength(2))
    await act(async () => settlers[1]?.resolveQuietly())
    await tick()
    act(() => release(1))
    await tick()

    expect(page.shown()).toBe('2')
  })

  it('shows the newer version, not an older watch value, when the reread after a save fails', async () => {
    const { arriveNewer, commit, failReads, item, settlers } = fakeItem()
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    page.update(1)
    act(() => commit(8))
    act(() => arriveNewer(9))
    failReads()
    await act(async () => settlers[0]?.resolveQuietly())
    await tick()

    expect(page.shown()).toBe('9')
  })

  it('keeps a watch event that arrives while the reread is held', async () => {
    const { commit, heldReadStarted, holdReads, item, settlers } = fakeItem()
    const page = mount(item)
    await waitFor(() => expect(page.shown()).toBe('0'))

    const release = holdReads()
    page.update(1)
    await act(async () => settlers[0]?.resolve())
    await waitFor(() => expect(heldReadStarted()).toBe(true))
    act(() => commit(8))
    expect(page.shown()).toBe('8')

    act(() => release(1))
    await tick()

    expect(page.shown()).toBe('8')
  })

  it('shows a newer version and becomes read-only during a pending save', async () => {
    const { arriveNewer, item } = fakeItem()
    const api = { update: (_: number) => {} }
    function Counter() {
      const [value, update, , readOnly] = useStorageItem(item)
      api.update = update
      return <output data-read-only={String(readOnly)}>{value}</output>
    }
    const { container } = render(<Counter />)
    await waitFor(() => expect(container.querySelector('output')?.textContent).toBe('0'))

    act(() => {
      void api.update(1)
      arriveNewer(9)
    })

    expect(container.querySelector('output')?.textContent).toBe('9')
    expect(container.querySelector('output')?.getAttribute('data-read-only')).toBe('true')
  })

  it('stays read-only after an ordinary pending-write echo follows a newer event', async () => {
    const { arriveNewer, commit, item, settlers } = fakeItem()
    const api: { update: (value: number) => Promise<SaveResult> } = {
      update: (_: number) => Promise.resolve('saved'),
    }
    function Counter() {
      const [value, update, , readOnly] = useStorageItem(item)
      api.update = update
      return <output data-read-only={String(readOnly)}>{value}</output>
    }
    const { container } = render(<Counter />)
    await waitFor(() => expect(container.querySelector('output')?.textContent).toBe('0'))

    let save: ReturnType<typeof api.update> | undefined
    act(() => {
      save = api.update(1)
      arriveNewer(9)
      commit(1)
    })

    const output = container.querySelector('output')
    expect(output?.textContent).toBe('9')
    expect(output?.getAttribute('data-read-only')).toBe('true')
    await expect(api.update(2)).resolves.toBe('refused')
    await act(async () => settlers[0]?.resolveQuietly())
    await save
  })

  it('lifts read-only in every hook once the reread after the last save finds no newer version', async () => {
    const { arriveNewer, commit, item, settlers } = fakeItem()
    const api = { update: (_: number) => Promise.resolve<SaveResult>('saved') }
    function Counter({ saves }: { saves?: boolean }) {
      const [value, update, , readOnly] = useStorageItem(item)
      if (saves) api.update = update
      return <output data-read-only={String(readOnly)}>{value}</output>
    }
    const { container } = render(
      <>
        <Counter saves />
        <Counter />
      </>,
    )
    const outputs = () => [...container.querySelectorAll('output')]
    await waitFor(() => expect(outputs().map((o) => o.textContent)).toEqual(['0', '0']))

    act(() => {
      void api.update(1)
      arriveNewer(9)
      commit(1)
    })
    expect(outputs().map((o) => o.getAttribute('data-read-only'))).toEqual(['true', 'true'])

    // What storage holds once the save lands was not written by a newer version.
    await act(async () => settlers[0]?.resolveQuietly())
    await tick()

    expect(outputs().map((o) => o.getAttribute('data-read-only'))).toEqual(['false', 'false'])
  })

  it('stays read-only once the last save settles while storage still holds a newer version', async () => {
    const { arriveNewer, commit, item: base, settlers } = fakeItem()
    let storedNewer = false
    const item: StorageItemLike<number> = {
      ...base,
      read: async () => ({ newer: storedNewer, value: await base.getValue() }),
    }
    const api = { update: (_: number) => Promise.resolve<SaveResult>('saved') }
    function Counter() {
      const [value, update, , readOnly] = useStorageItem(item)
      api.update = update
      return <output data-read-only={String(readOnly)}>{value}</output>
    }
    const { container } = render(<Counter />)
    await waitFor(() => expect(container.querySelector('output')?.textContent).toBe('0'))

    act(() => {
      void api.update(1)
      storedNewer = true
      arriveNewer(9)
      commit(1)
    })
    // Our write lost to the newer version: storage still holds its value.
    act(() => arriveNewer(9))
    await act(async () => settlers[0]?.resolveQuietly())
    await tick()

    const output = container.querySelector('output')
    expect(output?.textContent).toBe('9')
    expect(output?.getAttribute('data-read-only')).toBe('true')
  })

  it('keeps the newer version value over later ordinary events during a pending save', async () => {
    const { arriveNewer, commit, item } = fakeItem()
    const api = { update: (_: number) => {} }
    function Counter() {
      const [value, update] = useStorageItem(item)
      api.update = update
      return <output>{value}</output>
    }
    const { container } = render(<Counter />)
    await waitFor(() => expect(container.querySelector('output')?.textContent).toBe('0'))

    act(() => {
      void api.update(1)
      arriveNewer(9)
      commit(8)
    })

    expect(container.querySelector('output')?.textContent).toBe('9')
  })

  it('puts back the stored value and says so when the write is rejected', async () => {
    const { item, settlers, store } = fakeItem(5)
    const onRejected = vi.fn()
    const page = mount(item, { onRejected })
    await waitFor(() => expect(page.shown()).toBe('5'))

    page.update(9)
    expect(page.shown()).toBe('9')
    store(5)
    await act(async () => settlers[0]?.reject(new Error('quota')))

    await waitFor(() => expect(page.shown()).toBe('5'))
    expect(onRejected).toHaveBeenCalledTimes(1)
  })

  it('still saves the next change after one was rejected', async () => {
    const { item, settlers, written } = fakeItem(5)
    const page = mount(item, { onRejected: () => {} })
    await waitFor(() => expect(page.shown()).toBe('5'))

    page.update(9)
    await act(async () => settlers[0]?.reject(new Error('quota')))
    await waitFor(() => expect(page.shown()).toBe('5'))
    page.update(7)

    expect(written).toEqual([9, 7])
    expect(page.shown()).toBe('7')
  })

  it('does not put back a value that a newer change has replaced', async () => {
    const { item, settlers, written } = fakeItem(5)
    const onRejected = vi.fn()
    const page = mount(item, { onRejected })
    await waitFor(() => expect(page.shown()).toBe('5'))

    page.update(9)
    page.update(7)
    await act(async () => settlers[0]?.reject(new Error('quota')))

    // The change behind it is on its way to storage: the state stays on it.
    expect(page.shown()).toBe('7')
    expect(written).toEqual([9, 7])
    await waitFor(() => expect(onRejected).toHaveBeenCalledTimes(1))
    expect(page.shown()).toBe('7')
  })

  it('reports one rejection, and stays on the latest value, when the first of three updates is rejected', async () => {
    const { item, settlers, store, written } = fakeItem(5)
    const onRejected = vi.fn()
    const page = mount(item, { onRejected })
    await waitFor(() => expect(page.shown()).toBe('5'))

    page.update(1)
    page.update(2)
    page.update(3)
    store(5)
    await act(async () => settlers[0]?.reject(new Error('quota')))
    await act(async () => settlers[1]?.resolve())
    await tick()

    // The second change never reached storage, and that is no rejection.
    expect(written).toEqual([1, 3])
    expect(onRejected).toHaveBeenCalledTimes(1)
    expect(page.shown()).toBe('3')
  })

  it('says when a change is saved', async () => {
    const { item, settlers } = fakeItem()
    const onSaved = vi.fn()
    const page = mount(item, { onSaved })
    await waitFor(() => expect(page.shown()).toBe('0'))

    page.update(1)
    expect(onSaved).not.toHaveBeenCalled()
    await act(async () => settlers[0]?.resolve())

    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it('does not say saved for a rejected change, or for one that a newer change replaced', async () => {
    const { item, settlers } = fakeItem()
    const onSaved = vi.fn()
    const page = mount(item, { onSaved })
    await waitFor(() => expect(page.shown()).toBe('0'))

    page.update(1)
    page.update(2)
    page.update(3)
    await act(async () => settlers[0]?.reject(new Error('quota')))
    expect(onSaved).not.toHaveBeenCalled()
    await act(async () => settlers[1]?.resolve())

    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it('reports a rejection without waiting to read the stored value, so a later save can clear it', async () => {
    const { holdReads, item, settlers } = fakeItem(5)
    const events: string[] = []
    const page = mount(item, {
      onRejected: () => events.push('rejected'),
      onSaved: () => events.push('saved'),
    })
    await waitFor(() => expect(page.shown()).toBe('5'))
    const release = holdReads()

    page.update(1)
    page.update(2)
    await act(async () => settlers[0]?.reject(new Error('quota')))
    await act(async () => settlers[1]?.resolve())
    release(5)
    await tick()

    // The newer change went through after the rejected one, so the last word is "saved".
    expect(events).toEqual(['rejected', 'saved'])
  })

  it('still reports the rejection, and leaves what is shown, when the stored value cannot be read', async () => {
    const { failReads, item, settlers } = fakeItem(5)
    const onRejected = vi.fn()
    const page = mount(item, { onRejected })
    await waitFor(() => expect(page.shown()).toBe('5'))
    failReads()

    page.update(9)
    await act(async () => settlers[0]?.reject(new Error('quota')))
    await tick()

    expect(onRejected).toHaveBeenCalledTimes(1)
    expect(page.shown()).toBe('9')
  })

  it('answers with the handlers it has at the end of the save, not the start', async () => {
    const { item, settlers } = fakeItem(5)
    const before = vi.fn()
    const after = vi.fn()
    const page = mount(item, { onRejected: before })
    await waitFor(() => expect(page.shown()).toBe('5'))

    page.update(9)
    page.rerender({ onRejected: after })
    await act(async () => settlers[0]?.reject(new Error('quota')))
    await tick()

    expect(before).not.toHaveBeenCalled()
    expect(after).toHaveBeenCalledTimes(1)
  })

  describe('a change worked out from the latest value', () => {
    const plus = (more: number) => (latest: number) => latest + more

    const mounted = async (start: number, handlers?: StorageItemOptions) => {
      const fake = fakeItem(start)
      const page = mount(fake.item, handlers)
      await waitFor(() => expect(page.shown()).toBe(String(start)))
      return { ...fake, page }
    }

    it('starts from the save in flight, not what is stored', async () => {
      const { page, settlers, written } = await mounted(1)

      page.update(10)
      page.change(plus(1))
      await tick()
      await act(async () => settlers[0]?.resolve())

      expect(written).toEqual([10, 11])
    })

    it('starts from the change waiting behind the save in flight', async () => {
      const { page, settlers, written } = await mounted(1)

      page.update(10)
      page.update(20)
      page.change(plus(1))
      await tick()
      await act(async () => settlers[0]?.resolve())

      expect(written).toEqual([10, 21])
    })

    it('starts from what is stored when nothing is on its way, even if the page has not heard of it', async () => {
      const { page, store, written } = await mounted(1)

      store(50)
      page.change(plus(1))
      await tick()

      expect(written).toEqual([51])
    })

    it('starts from a save that began while storage was being read', async () => {
      const { holdReads, page, settlers, written } = await mounted(1)

      const release = holdReads()
      page.change(plus(1))
      page.update(10)
      await act(async () => release(1))
      await act(async () => settlers[0]?.resolve())

      expect(written).toEqual([10, 11])
    })

    it('reads again when a save began and ended while storage was being read', async () => {
      const { holdReads, page, settlers, store, written } = await mounted(1)

      const release = holdReads()
      page.change(plus(1))
      page.update(10)
      // Its echo has not come yet, as in Chrome.
      store(10)
      await act(async () => settlers[0]?.resolveQuietly())
      await tick()
      await act(async () => release(1))
      await tick()

      expect(written).toEqual([10, 11])
    })

    it('reads again when another tab saved while storage was being read', async () => {
      const { commit, holdReads, page, written } = await mounted(1)

      const release = holdReads()
      page.change(plus(1))
      act(() => commit(50))
      await act(async () => release(1))
      await tick()

      expect(written).toEqual([51])
    })

    it('starts from what is stored, not a refused save, while that is being put back', async () => {
      const { holdReads, page, settlers, written } = await mounted(1)

      page.update(10)
      const release = holdReads()
      await act(async () => settlers[0]?.reject(new Error('quota')))
      page.change(plus(1))
      await tick()
      await act(async () => release(1))
      await tick()

      expect(written).toEqual([10, 2])
    })

    it('starts from the save queued behind a refused one', async () => {
      const { holdReads, page, settlers, written } = await mounted(1)

      page.update(10)
      page.update(20)
      const release = holdReads()
      await act(async () => settlers[0]?.reject(new Error('quota')))
      page.change(plus(1))
      await tick()
      await act(async () => settlers[1]?.resolve())
      await act(async () => release(1))
      await tick()

      expect(written).toEqual([10, 20, 21])
    })

    it('starts from what another tab stored once the last save is written, though an earlier refused one is still being put back', async () => {
      const { commit, holdReads, page, settlers, written } = await mounted(1)

      page.update(10)
      page.update(20)
      const release = holdReads()
      await act(async () => settlers[0]?.reject(new Error('quota')))
      await act(async () => settlers[1]?.resolve())
      act(() => commit(50))
      page.change(plus(1))
      await tick()
      await act(async () => release(1))
      await tick()

      expect(written).toEqual([10, 20, 51])
    })

    it('starts from a save that began while storage was being read, though that read fails', async () => {
      const onRejected = vi.fn()
      const { holdReads, page, settlers, written } = await mounted(1, { onRejected })

      const held = holdReads()
      page.change(plus(1))
      page.update(10)
      await act(async () => held.reject(new Error('cannot read')))
      await act(async () => settlers[0]?.resolve())

      expect(written).toEqual([10, 11])
      expect(onRejected).not.toHaveBeenCalled()
    })

    it('keeps both of two quick changes', async () => {
      const { page, settlers, written } = await mounted(1)

      page.change(plus(1))
      page.change(plus(10))
      await tick()
      await act(async () => settlers[0]?.resolve())

      expect(written).toEqual([2, 12])
    })

    it('saves nothing when the value is given back as it was', async () => {
      const { page, written } = await mounted(1)

      page.change((latest) => latest)
      await tick()

      expect(written).toEqual([])
    })

    it('saves nothing, and says so, when storage cannot be read', async () => {
      const onRejected = vi.fn()
      const { failReads, page, written } = await mounted(1, { onRejected })

      failReads()
      page.change(plus(1))
      await tick()

      expect(written).toEqual([])
      expect(onRejected).toHaveBeenCalledOnce()
      expect(page.shown()).toBe('1')
    })
  })

  describe('with two hooks on one item', () => {
    it('writes one change at a time between them', async () => {
      const { item, settlers, written } = fakeItem()
      const a = mount(item)
      const b = mount(item)
      await waitFor(() => expect(a.shown()).toBe('0'))

      a.update(9)
      b.update(7)

      expect(written).toEqual([9])
      await act(async () => settlers[0]?.resolve())
      expect(written).toEqual([9, 7])
    })

    it('does not put either back to a value that a change from the other has replaced', async () => {
      const { commit, item, settlers, store } = fakeItem(5)
      const a = mount(item, { onRejected: () => {} })
      const b = mount(item, { onRejected: () => {} })
      await waitFor(() => expect(a.shown()).toBe('5'))
      await waitFor(() => expect(b.shown()).toBe('5'))

      a.update(9)
      b.update(7)
      store(5)
      await act(async () => settlers[0]?.reject(new Error('quota')))
      await tick()

      // The stored 5 is out of date the moment the 7 is on its way.
      expect(a.shown()).not.toBe('5')
      expect(b.shown()).toBe('7')

      await act(async () => {
        settlers[1]?.resolve()
        commit(7)
      })
      await tick()
      expect(a.shown()).toBe('7')
      expect(b.shown()).toBe('7')
    })

    it("doesn't show a stale echo in either hook while the other hook has a save pending", async () => {
      const { item, settlers } = fakeItem()
      const a = mount(item)
      const b = mount(item)
      await waitFor(() => expect(a.shown()).toBe('0'))
      await waitFor(() => expect(b.shown()).toBe('0'))

      a.update(1)
      a.update(2)
      await act(async () => settlers[0]?.resolve())

      expect(a.shown()).toBe('2')
      expect(b.shown()).toBe('2')
    })
  })
})
