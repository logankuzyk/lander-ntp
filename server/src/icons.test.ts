import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'

import { exportIcons, sweepIcons } from './icons.js'
import { readMark, SettingsStore } from './settingsStore.js'

const databases: DatabaseSync[] = []
const DAY = 24 * 60 * 60 * 1000
const icon = (base64 = 'YQ==') => ({ data: `data:image/webp;base64,${base64}`, v: 1 })
const numbered = (count: number) => String(count).padStart(8, '0')
/** A Layout of a Widget the server knows nothing of, with these icons somewhere in its options. */
const layout = (...ids: string[]) => ({ v: 2, widgets: [{ options: { deep: [{ ids }] } }] })

/** A store with a clock to move on, and short words for account `a`. */
function makeStore() {
  const db = new DatabaseSync(':memory:')
  databases.push(db)
  db.exec("CREATE TABLE user (id TEXT PRIMARY KEY); INSERT INTO user (id) VALUES ('a'), ('b')")
  let edits = 0
  let now = Date.parse('2026-01-01T00:00:00.000Z')
  const store = new SettingsStore(db, { now: () => new Date(now) })
  return {
    add: (id: string, value: unknown = icon(), user = 'a') => store.put(user, `icon:${id}`, value),
    db,
    icons: (user = 'a') => store.get(user).icons.map((name) => name.replace('icon:', '')),
    name: (...ids: string[]) =>
      store.put('a', 'layout', layout(...ids), readMark({ edit: { id: `e${(edits += 1)}` } })),
    nightly: () => sweepIcons(db, new Date(now)),
    pass: (time: number) => {
      now += time
    },
    rev: () => store.get('a').rev,
    store,
  }
}

afterEach(() => {
  for (const db of databases.splice(0)) db.close()
})

describe('an account’s icons', () => {
  it('are listed by name, and given one at a time with everything in them', () => {
    const { add, icons, store } = makeStore()
    const value = { ...icon(), future: { kept: true } }
    expect(add('one00000', value)).toMatchObject({ changed: true, rev: 1 })
    expect(add('two00000')).toMatchObject({ changed: true, rev: 2 })
    expect(icons()).toEqual(['one00000', 'two00000'])
    expect(JSON.stringify(store.get('a'))).not.toContain('base64')
    expect(store.getOne('a', 'icon:one00000')).toEqual({ v: 1, value })
    expect(store.getOne('a', 'icon:nothing0')).toBeUndefined()
  })

  it('are written once: the same again changes nothing, and other content is refused', () => {
    const { add, rev, store } = makeStore()
    add('one00000')
    expect(add('one00000', { data: icon().data })).toMatchObject({ changed: false, rev: 1 })
    expect(add('one00000', icon('Yg=='))).toBe('other_content')
    expect(store.getOne('a', 'icon:one00000')?.value).toEqual(icon())
    expect(rev()).toBe(1)
  })

  it('are of each account alone, and go with it', () => {
    const { add, db, icons } = makeStore()
    add('one00000')
    expect(add('one00000', icon('Yg=='), 'b')).toMatchObject({ changed: true, rev: 1 })
    db.exec("DELETE FROM user WHERE id = 'a'")
    expect(db.prepare('SELECT user_id FROM settings_icon').all()).toEqual([{ user_id: 'b' }])
    expect(icons('b')).toEqual(['one00000'])
  })

  it.each([
    ['one0000', 'unknown_item'],
    ['one000000', 'unknown_item'],
    ['ONE00000', 'unknown_item'],
    ['one_0000', 'unknown_item'],
  ])('are refused under the id %s, which the extension never makes', (id, error) => {
    expect(makeStore().add(id)).toBe(error)
  })

  it.each([
    ['an address', { data: 'https://example.com/icon.png', v: 1 }],
    ['an SVG', { data: 'data:image/svg+xml;base64,YQ==', v: 1 }],
    ['broken base64', icon('YQ')],
    ['too long a URL', icon('A'.repeat(6000))],
    ['a newer version', { ...icon(), v: 2 }],
    ['nothing', null],
  ])('are refused when they are %s', (_name, value) => {
    expect(makeStore().add('one00000', value)).toBe('invalid')
  })

  it('take the largest one the extension makes, and none over 8,192 bytes in all', () => {
    const { add } = makeStore()
    const largest = icon('A'.repeat(5976))
    expect(largest.data.length).toBeGreaterThan(5996)
    expect(add('one00000', largest)).toMatchObject({ changed: true })
    expect(add('two00000', { ...largest, more: 'x'.repeat(2200) })).toBe('too_large')
  })

  it('say what a dry run would do, and do nothing', () => {
    const { icons, store } = makeStore()
    const dryRun = readMark({ dryRun: true })!
    expect(store.put('a', 'icon:one00000', icon(), dryRun)).toMatchObject({ changed: true })
    expect(icons()).toEqual([])
  })
})

describe('an icon that the account’s Layout does not name', () => {
  it('goes at the first Layout save after 7 days, and not before', () => {
    const { add, icons, name, pass, rev } = makeStore()
    add('one00000')
    add('two00000')
    name('one00000', 'two00000')
    pass(30 * DAY)
    name('two00000')
    pass(7 * DAY - 1)
    name('two00000', 'more')
    expect(icons()).toEqual(['one00000', 'two00000'])
    pass(1)
    const before = rev()
    expect(name('two00000')).toMatchObject({ rev: before + 1 })
    expect(icons()).toEqual(['two00000'])
  })

  it('goes in the nightly sweep, which tells the devices by the revision', () => {
    const { add, icons, name, nightly, pass, rev } = makeStore()
    add('one00000')
    add('two00000')
    add('three000', icon(), 'b')
    name('two00000')
    pass(7 * DAY - 1)
    nightly()
    expect(rev()).toBe(3)
    expect(icons()).toHaveLength(2)
    pass(1)
    nightly()
    expect(icons()).toEqual(['two00000'])
    expect(icons('b')).toEqual([])
    expect(rev()).toBe(4)
    nightly()
    expect(rev()).toBe(4)
  })

  it('starts its 7 days again once a Layout has named it, or it has been sent again', () => {
    const { add, icons, name, nightly, pass } = makeStore()
    add('one00000')
    pass(6 * DAY)
    name('one00000')
    name()
    pass(6 * DAY)
    nightly()
    expect(icons()).toEqual(['one00000'])
    add('one00000')
    pass(6 * DAY)
    nightly()
    expect(icons()).toEqual(['one00000'])
    pass(DAY)
    nightly()
    expect(icons()).toEqual([])
  })

  it('stays for a Layout of a version the server does not know, whatever it is in', () => {
    const { add, icons, nightly, pass, store } = makeStore()
    add('one00000')
    store.put('a', 'layout', { picture: 'https://x.test/one00000.png', v: 9, widgets: [] })
    pass(30 * DAY)
    nightly()
    expect(icons()).toEqual(['one00000'])
  })

  it('is not swept by a refused Layout or a dry run', () => {
    const { add, icons, name, pass, store } = makeStore()
    add('one00000')
    name('one00000')
    store.put('a', 'layout', layout(), readMark({ dryRun: true }))
    expect(store.put('a', 'layout', { v: 1, widgets: [] })).toBe('older_version')
    pass(8 * DAY)
    expect(name('one00000', 'more')).toMatchObject({ changed: true })
    expect(icons()).toEqual(['one00000'])
  })
})

describe('at the limit of 32', () => {
  const fill = () => {
    const made = makeStore()
    const ids = Array.from({ length: 32 }, (_, count) => numbered(count))
    for (const id of ids) made.add(id)
    return { ...made, ids }
  }

  it('the icon not named for longest goes first, whatever its age', () => {
    const { add, icons, ids, name, pass } = fill()
    name(...ids)
    pass(DAY)
    // The newer of the two is let go of first.
    name(...ids.filter((id) => id !== ids[9]))
    pass(DAY)
    name(...ids.filter((id) => id !== ids[4] && id !== ids[9]))
    expect(add('new00000')).toMatchObject({ changed: true })
    expect(icons()).toHaveLength(32)
    expect(icons()).not.toContain(ids[9])
    expect(icons()).toContain(ids[4])
  })

  it('one more is refused when all are named, and nothing goes', () => {
    const { add, icons, ids, name, rev } = fill()
    name(...ids)
    const before = rev()
    expect(add('new00000')).toBe('too_many_icons')
    expect(add(ids[0]!)).toMatchObject({ changed: false })
    expect(icons()).toEqual(ids)
    expect(rev()).toBe(before)
    name(...ids.slice(1))
    expect(add('new00000')).toMatchObject({ changed: true })
  })
})

describe('a database that no server with icons has opened', () => {
  it('has none to sweep or export', () => {
    const db = new DatabaseSync(':memory:')
    databases.push(db)
    expect(() => sweepIcons(db, new Date())).not.toThrow()
    expect(exportIcons(db, 'a')).toEqual({})
  })
})
