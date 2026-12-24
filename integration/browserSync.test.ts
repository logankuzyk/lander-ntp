import { describe, expect, it } from 'vitest'

import { DEFAULT_SETTINGS } from '../src/settings/schema.js'
import { accountItems, type Device, makeDevice, makeServer, pass, puts, quiet } from './devices.js'
import { FakeBrowserSync, type SyncedArea } from './fakeStorage.js'

// A and B share a browser sync, which carries the same items as the account, late. C is apart. An
// edit is told by its font: `edit(device, '1')` is a person choosing the font called 1.

const font = (name: string) => ({ ...DEFAULT_SETTINGS, font: name })
const edit = (device: Device, name: string) => device.edit({ settings: font(name) })
const shown = async (device: Device) =>
  ((await device.page()).settings as { font: string } | undefined)?.font

/** With `sibling`, D is on the browser sync of A and B too, and signed out: an older Lander is alike. */
async function household({ sibling = false } = {}) {
  const server = await makeServer()
  const browserSync = new FakeBrowserSync()
  const [areaA, areaB] = [browserSync.join(), browserSync.join()]
  const a = makeDevice(server, areaA)
  const b = makeDevice(server, areaB)
  const c = makeDevice(server)
  await edit(a, '0')
  await a.signIn()
  for (const device of [b, c]) await device.signIn()
  const areas = [areaA, areaB]
  const all = [a, b, c]
  if (sibling) {
    areas.push(browserSync.join())
    all.push(makeDevice(server, areas.at(-1)))
  }
  const pages = () => Promise.all(all.map(shown))
  /** Leaves everyone alone with their pages open until nothing more happens. */
  const settle = async () => {
    server.isUp = true
    for (const device of all) device.open()
    for (let isMoving = true, rounds = 0; isMoving; rounds += 1) {
      expect(rounds, 'rounds without coming to rest').toBeLessThan(12)
      isMoving = false
      for (const area of areas) isMoving = area.deliver() || isMoving
      await quiet(server)
      const before = [...(await pages()), puts(server).length].join()
      for (const device of all) await device.view()
      const after = [...(await pages()), puts(server).length].join()
      isMoving = isMoving || before !== after
      // What they wrote as they opened is still to be delivered.
      for (const area of areas) isMoving = area.deliver() || isMoving
    }
  }
  await settle()
  // The hour in which this browser's own old page may still arrive is over.
  pass(61)
  await settle()
  const account = async () =>
    ((await accountItems(c)).settings as { font: string } | undefined)?.font
  return { a, account, all, areaA, areaB, areas, b, c, pages, server, settle }
}

describe('a value that browser sync brings late', () => {
  it('does not go over an edit made apart, when its browser was closed meanwhile', async () => {
    const { a, areaB, b, c, pages, settle } = await household()
    b.stop()
    await edit(a, '1')
    await quiet(a.server)
    areaB.deliver()
    await c.view()
    await edit(c, '2')
    await quiet(a.server)

    await b.view()
    expect(await shown(b)).toBe('2')
    await settle()
    expect(await pages()).toEqual(['2', '2', '2'])
  })

  it('does not go over the edit that came after it on the same browser', async () => {
    const { a, areaB, b, pages, server, settle } = await household()
    await edit(a, '1')
    await quiet(server)
    await edit(a, '2')
    await quiet(server)
    areaB.deliver(1)
    await quiet(server)
    expect(await shown(b)).toBe('2')
    await settle()
    expect(await pages()).toEqual(['2', '2', '2'])
  })

  it('does not go over it when the first was never sent, as the second came at once', async () => {
    const { a, account, areaB, pages, server, settle } = await household()
    await Promise.all([edit(a, '1'), edit(a, '2')])
    await quiet(server)
    expect(await account()).toBe('2')
    areaB.deliver(1)
    await quiet(server)
    expect(await account()).toBe('2')
    await settle()
    expect(await pages()).toEqual(['2', '2', '2'])
  })

  it('does not let an edit whose answer was lost go over a later one', async () => {
    const { a, b, c, pages, server, settle } = await household()
    a.losesAnswer = true
    await edit(a, '1')
    await quiet(server)
    a.stop()
    await b.view()
    await c.view()
    expect(await shown(c)).toBe('1')
    await edit(c, '2')
    await quiet(server)

    await a.view()
    expect(await shown(a)).toBe('2')
    await settle()
    expect(await pages()).toEqual(['2', '2', '2'])
  })

  it('does not let an edit another browser sent for it go over a later one', async () => {
    const { a, areaB, c, pages, server, settle } = await household()
    // Saved, and the tab gone before it was sent. B gets it by browser sync, and sends it.
    server.isUp = false
    await edit(a, '1')
    await quiet(server)
    a.stop()
    server.isUp = true
    areaB.deliver()
    await quiet(server)
    await c.view()
    expect(await shown(c)).toBe('1')
    await edit(c, '2')
    await quiet(server)

    await a.view()
    await settle()
    expect(await pages()).toEqual(['2', '2', '2'])
  })

  it('does not go over a value just pulled, which Chrome lets it replace', async () => {
    const { a, areaB, b, c, pages, server, settle } = await household()
    b.stop()
    await edit(a, '1')
    await quiet(server)
    await c.view()
    await edit(c, '2')
    await quiet(server)
    await b.view()
    expect(await shown(b)).toBe('2')
    areaB.override('settings', font('1'))
    await quiet(server)
    expect(await shown(b)).toBe('2')

    // And the same when no tab was open to see it come.
    b.stop()
    areaB.override('settings', font('1'))
    await b.view()
    await settle()
    expect(await pages()).toEqual(['2', '2', '2'])
  })
})

describe('what does reach the account', () => {
  it('is a sibling’s change that only browser sync carries, back to an old page too', async () => {
    const { a, areaA, areaB, pages, server, settle } = await household()
    await edit(a, '1')
    await settle()
    pass(20)
    await settle()
    // An older Lander, or one signed out, on the same browser sync.
    for (const name of ['0', '1', 'new', '0']) {
      areaB.override('settings', font(name))
      areaA.override('settings', font(name))
      await quiet(server)
      await settle()
      expect(await pages()).toEqual([name, name, name])
    }
  })

  it('is an edit back to a page that everyone has had', async () => {
    const { a, c, pages, settle } = await household()
    await edit(a, '1')
    await settle()
    await edit(c, '0')
    await settle()
    expect(await pages()).toEqual(['0', '0', '0'])
  })

  it('is an edit made offline, once, though its tab closed at once', async () => {
    const { a, pages, server, settle } = await household()
    server.isUp = false
    await edit(a, '1')
    a.stop()
    server.isUp = true
    await a.view()
    await settle()
    expect(await pages()).toEqual(['1', '1', '1'])
  })
})

describe('a page changed while signed out', () => {
  it('raises the question at the next sign-in, though the account has held it', async () => {
    const { a, account, server } = await household()
    await edit(a, '1')
    await quiet(server)
    await a.account.signOut()
    await edit(a, '0')
    pass(60)
    await a.signIn()
    expect(a.sync.status.needsChoice).toBe(true)
    expect(await shown(a)).toBe('0')
    expect(await account()).toBe('1')
    await a.sync.choose('browser')
    await quiet(server)
    expect(await account()).toBe('0')
  })
})

describe('an old page that comes just after a first sign-in', () => {
  it('raises the question, and goes nowhere until it is answered', async () => {
    const { c, server } = await household()
    const browserSync = new FakeBrowserSync()
    const area: SyncedArea = browserSync.join()
    c.stop()
    await c.account.signOut()
    const fresh = makeDevice(server, area)
    await fresh.signIn()
    expect(await shown(fresh)).toBe('0')

    area.override('settings', font('mine'))
    await quiet(server)
    expect(fresh.sync.status.needsChoice).toBe(true)
    expect(((await accountItems(fresh)).settings as { font: string }).font).toBe('0')
    await fresh.sync.choose('browser')
    await quiet(server)
    expect(((await accountItems(fresh)).settings as { font: string }).font).toBe('mine')
  })
})

/** Mulberry32, so that a seed that fails can be run again. */
const randomFrom = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
}

describe('three devices and a signed-out sibling, whatever happens', () => {
  it.each([1, 2, 3, 5, 8])(
    'end on one page, and never lose an edit made in quiet conditions (seed %i)',
    async (seed) => {
      const { all, areas, c, pages, server, settle } = await household({ sibling: true })
      const sibling = all[3]!
      const random = randomFrom(seed)
      const pick = <T>(from: readonly T[]) => from[Math.floor(random() * from.length)]!
      const log: string[] = []
      const fonts = ['0']
      /** A new page, or one that someone has had before. */
      const someFont = () => {
        if (random() < 0.3) return pick(fonts)
        fonts.push(String(fonts.length))
        return fonts.at(-1)!
      }
      const nameOf = (device: Device) => 'ABCD'[all.indexOf(device)]

      for (let epoch = 0; epoch < 3; epoch += 1) {
        for (let step = 0; step < 14; step += 1) {
          const device = pick(all)
          const turn = random()
          if (turn < 0.35) {
            device.open()
            const name = someFont()
            log.push(`${nameOf(device)} edits ${name}`)
            await edit(device, name)
            if (random() < 0.3) device.stop()
          } else if (turn < 0.45) {
            log.push(`${nameOf(device)} closes`)
            device.stop()
          } else if (turn < 0.65) {
            log.push(`${nameOf(device)} looks`)
            await device.view()
          } else if (turn < 0.8) {
            log.push('browser sync delivers one')
            pick(areas).deliver(1)
          } else if (turn < 0.87) {
            server.isUp = !server.isUp
            log.push(`the server is ${server.isUp ? 'up' : 'down'}`)
          } else if (turn < 0.94) {
            log.push(`${nameOf(device)} loses an answer`)
            device.losesAnswer = true
          } else {
            log.push('time passes')
            pass(Math.floor(random() * 30))
          }
          if (random() < 0.5) await quiet(server)
        }
        for (const device of all) device.losesAnswer = false
        await settle()
        const [first, ...others] = await pages()
        expect(others, log.join('\n')).toEqual([first, first, first])

        // In quiet conditions: everyone agrees, and for a while has, and one person makes one change.
        pass(11)
        await settle()
        const device = pick(all)
        const name = someFont()
        log.push(`${nameOf(device)} edits ${name}, in quiet`)
        await edit(device, name)
        if (random() < 0.5) device.stop()
        await settle()
        expect(await pages(), log.join('\n')).toEqual([name, name, name, name])
        expect(((await accountItems(c)).settings as { font: string }).font).toBe(name)

        // The next day, with no tab opened in between, someone goes back on the signed-out browser.
        for (const other of all) other.stop()
        pass(24 * 60)
        log.push(`D goes back to ${first}`)
        await edit(sibling, first!)
        await settle()
        expect(await pages(), log.join('\n')).toEqual([first, first, first, first])
      }
    },
  )
})
