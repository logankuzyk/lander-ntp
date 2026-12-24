import { expect, it } from 'vitest'

import { Turns } from './turns.js'

/** Work that lasts until it is told to end. */
function makeWork(log: string[], name: string) {
  let end = () => undefined as void
  const ended = new Promise<void>((resolve) => {
    end = resolve
  })
  const work = async () => {
    log.push(`${name} starts`)
    await ended
    log.push(`${name} ends`)
  }
  return { end, work }
}

const soon = () => new Promise((resolve) => setTimeout(resolve, 0))

it('does one at a time for a key, one that came late included, and forgets the key after', async () => {
  const turns = new Turns()
  const log: string[] = []
  const [first, second, third] = ['first', 'second', 'third'].map((name) => makeWork(log, name))
  const started = [turns.take('a', first!.work), turns.take('a', second!.work)]
  await soon()
  expect(log).toEqual(['first starts'])
  first!.end()
  await soon()
  started.push(turns.take('a', third!.work))
  await soon()
  expect(log).toEqual(['first starts', 'first ends', 'second starts'])
  second!.end()
  third!.end()
  await Promise.all(started)
  expect(log.slice(3)).toEqual(['second ends', 'third starts', 'third ends'])
  expect(turns.size).toBe(0)
})

it('goes on after a failure, which only its own caller hears of', async () => {
  const turns = new Turns()
  const failed = turns.take('a', () => Promise.reject(new Error('made up')))
  const next = turns.take('a', async () => 'done')
  await expect(failed).rejects.toThrow('made up')
  expect(await next).toBe('done')
  expect(turns.size).toBe(0)
})

it('keeps no key waiting for another', async () => {
  const turns = new Turns()
  const { end, work } = makeWork([], 'slow')
  const slow = turns.take('a', work)
  expect(await turns.take('b', async () => 'done')).toBe('done')
  end()
  await slow
})
