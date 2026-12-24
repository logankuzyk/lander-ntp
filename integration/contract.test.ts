import { describe, expect, it } from 'vitest'

import { contentHash } from '../src/sync/edits.js'
import { content } from '../src/sync/shapes/index.js'
import { fakeAccountServer } from '../src/test/accountServer.js'
import { makeDevice, makeServer } from './devices.js'

// The unit tests and the stories run against a server in memory (src/test/accountServer.ts). It is
// only as good as it is alike: here both are sent the same and must answer the same.

const layout = (name: string, v = 2) => ({ v, widgets: [{ id: name }] })
const seen = (...dismissed: string[]) => ({ dismissed, welcomed: true })
const hash = (value: unknown) => contentHash(content(value))

type Step = [name: string, item: string, body: () => object | Promise<object>]

const STEPS: Step[] = [
  ['an arrival to an empty account', 'layout', () => ({ value: layout('one') })],
  ['the same again', 'layout', () => ({ value: layout('one') })],
  ['an edit', 'layout', () => ({ edit: { id: 'e2' }, value: layout('two') })],
  ['the edit again', 'layout', () => ({ edit: { id: 'e2' }, value: layout('two') })],
  ['an arrival it held', 'layout', () => ({ value: layout('one') })],
  ['the same in a dry run', 'layout', () => ({ dryRun: true, value: layout('one') })],
  ['a new one in a dry run', 'layout', () => ({ dryRun: true, value: layout('three') })],
  ['that one after all', 'layout', () => ({ value: layout('three') })],
  ['an edit that was taken', 'layout', () => ({ edit: { id: 'e2' }, value: layout('two') })],
  [
    'an edit that names what it replaced',
    'layout',
    async () => ({
      edit: { id: 'e4', replaced: [await hash(layout('typed'))] },
      value: layout('4'),
    }),
  ],
  ['an arrival of what it replaced', 'layout', () => ({ value: layout('typed') })],
  [
    'an edit that has arrived since',
    'layout',
    () => ({ edit: { base: 1, id: 'e5' }, value: layout('three') }),
  ],
  [
    'an edit back to what arrived before it',
    'layout',
    () => ({ edit: { base: 4, id: 'e6' }, value: layout('three') }),
  ],
  [
    'an old arrival over something else',
    'layout',
    async () => ({ over: await hash(layout('one')), value: layout('two') }),
  ],
  [
    'an old arrival over what is held',
    'layout',
    async () => ({ over: await hash(layout('three')), value: layout('two') }),
  ],
  ['an older version', 'layout', () => ({ value: layout('two', 1) })],
  ['a newer Layout', 'layout', () => ({ value: layout('new', 3) })],
  ['a Layout over a newer one', 'layout', () => ({ edit: { id: 'e7' }, value: layout('two') })],
  ['another newer Layout', 'layout', () => ({ value: layout('newer', 3) })],
  ['a newer Layout with no Widgets', 'layout', () => ({ value: { v: 3 } })],
  ['settings nobody can read', 'settings', () => ({ value: { v: 1 } })],
  ['onboarding', 'onboarding', () => ({ value: seen('a') })],
  ['onboarding that gained', 'onboarding', () => ({ value: seen('a', 'b') })],
  ['onboarding as it was', 'onboarding', () => ({ value: seen('a') })],
  ['newer onboarding', 'onboarding', () => ({ value: { ...seen('a'), v: 2 } })],
  ['too much', 'layout', () => ({ value: { ...layout('big', 3), padding: 'x'.repeat(9000) } })],
  ['an item it does not keep', 'background', () => ({ value: {} })],
]

describe('the server the unit tests have', () => {
  it('answers as the real one does', async () => {
    const server = await makeServer()
    const device = makeDevice(server)
    await device.signIn()
    device.stop()
    const session = await device.account.session()
    const fake = fakeAccountServer()

    const answers: unknown[] = []
    for (const [name, item, body] of STEPS) {
      const init = { body: JSON.stringify(await body()), method: 'PUT' }
      const [real, faked] = await Promise.all([
        device.account.send(session?.token, `/v1/sync/${item}`, init),
        fake.fetch(`https://fake.test/v1/sync/${item}`, init),
      ])
      const answer = [real.status, await real.json()]
      expect([faked.status, await faked.json()], name).toEqual(answer)
      answers.push(answer)
    }
    expect(new Set(answers.map((answer) => (answer as [number])[0]))).toEqual(
      new Set([200, 404, 409, 413, 422]),
    )
    const real = await device.account.send(session?.token, '/v1/sync')
    const faked = await fake.fetch('https://fake.test/v1/sync')
    for (const answer of [real, faked]) {
      expect(Date.parse(answer.headers.get('date') ?? '')).not.toBeNaN()
    }
    const { tag, ...said } = (await real.json()) as { tag: string }
    const { tag: fakedTag, ...fakedSaid } = (await faked.json()) as { tag: string }
    expect(fakedSaid).toEqual(said)
    const unchanged = (value: string) => ({ headers: { 'if-none-match': `"${value}"` } })
    expect([
      (await device.account.send(session?.token, '/v1/sync', unchanged(tag))).status,
      (await fake.fetch('https://fake.test/v1/sync', unchanged(fakedTag))).status,
    ]).toEqual([304, 304])
  })
})
