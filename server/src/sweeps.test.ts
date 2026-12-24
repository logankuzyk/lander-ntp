import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { orAborted, pause } from './abort.js'
import { Sweeps } from './sweeps.js'

const HOUR = 60 * 60 * 1000
const clock = { now: () => new Date() }
let sweeps: Sweeps
let logged: string[]
/** What ran, and when. */
let ran: string[]

const note = (name: string) => async () => {
  ran.push(`${name} ${new Date().toISOString()}`)
}

/** A sweep that lasts until it is told to end, or longer than that when it does not listen. */
function makeSlow({ listens }: { listens: boolean }) {
  let end = () => undefined as void
  const ended = new Promise<void>((resolve) => {
    end = resolve
  })
  return { end, sweep: (signal: AbortSignal) => (listens ? orAborted(ended, signal) : ended) }
}

async function isSettled(promise: Promise<unknown>): Promise<boolean> {
  let settled = false
  void promise.finally(() => {
    settled = true
  })
  await vi.advanceTimersByTimeAsync(0)
  return settled
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2027-01-01T00:00:00Z') })
  sweeps = new Sweeps(clock)
  logged = []
  ran = []
  vi.spyOn(console, 'error').mockImplementation((line) => {
    logged.push(String(line))
  })
})

afterEach(async () => {
  await sweeps.stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the nightly sweeps', () => {
  it('run once a night at 08:41 UTC, in the order they were registered', async () => {
    sweeps.register('one', note('one'))
    sweeps.register('two', note('two'))
    sweeps.start()
    await vi.advanceTimersByTimeAsync(8 * HOUR + 41 * 60_000 - 1)
    expect(ran).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(ran).toEqual(['one 2027-01-01T08:41:00.000Z', 'two 2027-01-01T08:41:00.000Z'])
    await vi.advanceTimersByTimeAsync(24 * HOUR - 1)
    expect(ran).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(ran.slice(2)).toEqual(['one 2027-01-02T08:41:00.000Z', 'two 2027-01-02T08:41:00.000Z'])
  })

  it('run one after another', async () => {
    const { end, sweep } = makeSlow({ listens: true })
    sweeps.register('slow', sweep)
    sweeps.register('next', note('next'))
    const run = sweeps.run()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(ran).toEqual([])
    end()
    await run
    expect(ran).toHaveLength(1)
  })

  it.each<[string, () => Promise<void>]>([
    ['fails', () => Promise.reject(new TypeError('of person@example.com'))],
    [
      'throws at once',
      () => {
        throw new TypeError('of person@example.com')
      },
    ],
  ])('go on after one that %s, that night and the next', async (_name, fail) => {
    sweeps.register('bad', fail)
    sweeps.register('good', note('good'))
    sweeps.start()
    await vi.advanceTimersByTimeAsync(48 * HOUR)
    expect(ran).toHaveLength(2)
    expect(logged.map((line) => JSON.parse(line) as object)).toEqual(
      Array(2).fill({
        error: 'TypeError',
        level: 'error',
        message: 'A nightly sweep failed',
        source: 'sweeps',
        sweep: 'bad',
      }),
    )
  })

  it('never run once stopped', async () => {
    sweeps.register('one', note('one'))
    sweeps.start()
    await sweeps.stop()
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(48 * HOUR)
    await sweeps.run()
    expect(ran).toEqual([])
  })

  it('end when stopped, with nothing logged, no next one and no next night', async () => {
    sweeps.register('slow', makeSlow({ listens: true }).sweep)
    sweeps.register('next', note('next'))
    sweeps.start()
    await vi.advanceTimersByTimeAsync(9 * HOUR)
    await sweeps.stop()
    expect(logged).toEqual([])
    expect(ran).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('are only stopped once the one that runs has ended', async () => {
    const { end, sweep } = makeSlow({ listens: false })
    sweeps.register('slow', sweep)
    void sweeps.run()
    const stopped = sweeps.stop()
    expect(await isSettled(stopped)).toBe(false)
    end()
    expect(await isSettled(stopped)).toBe(true)
  })
})

describe('waiting that can be ended', () => {
  it('ends a pause at once and leaves no timer', async () => {
    const controller = new AbortController()
    const paused = pause(1000, controller.signal)
    controller.abort()
    await expect(paused).rejects.toThrow()
    expect(vi.getTimerCount()).toBe(0)
    await expect(pause(1000, controller.signal)).rejects.toThrow()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('gives the answer, or the failure, of what it waits for', async () => {
    const { signal } = new AbortController()
    expect(await orAborted(Promise.resolve('done'), signal)).toBe('done')
    expect(await orAborted(Promise.resolve('done'))).toBe('done')
    await expect(orAborted(Promise.reject(new Error('made up')), signal)).rejects.toThrow('made up')
  })
})
