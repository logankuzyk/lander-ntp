import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'

import { SYNC_LAYOUT } from '@/sync/shapes/fixtures.js'

import { openDatabase } from './database.js'
import { contentHash, readMark, SettingsStore } from './settingsStore.js'

const databases: DatabaseSync[] = []

function makeStore() {
  const db = new DatabaseSync(':memory:')
  databases.push(db)
  db.exec('CREATE TABLE user (id TEXT PRIMARY KEY)')
  db.prepare('INSERT INTO user (id) VALUES (?)').run('account-a')
  return new SettingsStore(db, { now: () => new Date('2026-01-01T00:00:00.000Z') })
}

afterEach(() => {
  for (const db of databases.splice(0)) db.close()
})

describe('SettingsStore', () => {
  it('round trips a 0.3.0 Layout unchanged', () => {
    const store = makeStore()
    expect(store.put('account-a', 'layout', SYNC_LAYOUT)).toMatchObject({
      changed: true,
      saved: { v: 2, value: SYNC_LAYOUT },
    })
    expect(store.get('account-a').items.layout).toEqual({ v: 2, value: SYNC_LAYOUT })
  })

  it('keeps a 0.2.3 settings document for its account', () => {
    const store = makeStore()
    const settings = {
      clock: { enabled: true, hour12: false, showDate: false, showSeconds: false },
      dim: true,
      font: 'system',
      photos: { frequency: 'every-visit', mode: 'cycle', pinnedId: null, tags: [] },
      weather: {
        enabled: false,
        fields: [
          { id: 'highLow', shown: true },
          { id: 'location', shown: false },
          { id: 'sun', shown: false },
          { id: 'condition', shown: false },
          { id: 'feelsLike', shown: false },
        ],
        followDevice: false,
        place: null,
        unit: 'celsius',
      },
    }

    expect(store.put('account-a', 'settings', settings)).toEqual({
      changed: true,
      rev: 1,
      saved: { v: 1, value: settings },
    })
    expect(store.get('account-a')).toEqual({
      icons: [],
      items: { settings: { v: 1, value: settings } },
      rev: 1,
    })
  })

  it('keeps layouts with widget types the server does not know', () => {
    const store = makeStore()
    const layout = { v: 1, widgets: [{ options: { preserved: true }, type: 'future-widget' }] }

    expect(store.put('account-a', 'layout', layout)).toMatchObject({
      changed: true,
      saved: { v: 1, value: layout },
    })
  })

  it('rejects a Layout that has no readable Widget list', () => {
    const store = makeStore()

    expect(store.put('account-a', 'layout', { v: 1, waiting: {} })).toBe('invalid')
  })

  it('tags a revision with this start of the server, as a restored dump repeats revisions', () => {
    const db = new DatabaseSync(':memory:')
    databases.push(db)
    db.exec("CREATE TABLE user (id TEXT PRIMARY KEY); INSERT INTO user (id) VALUES ('account-a')")
    const store = new SettingsStore(db)
    store.put('account-a', 'layout', { v: 2, widgets: [] })
    expect(store.tag(1)).toBe(store.tag(1))
    expect(store.tag(1)).not.toBe(store.tag(2))
    expect(new SettingsStore(db).tag(1)).not.toBe(store.tag(1))
  })

  it('uses version 1 when a layout omits its version', () => {
    const store = makeStore()
    const layout = { widgets: [{ options: {}, type: 'clock' }] }

    expect(store.put('account-a', 'layout', layout)).toMatchObject({
      saved: { v: 1, value: layout },
    })
  })

  it('accepts an item of exactly 8,192 UTF-8 bytes and rejects 8,193', () => {
    const store = makeStore()
    const prefix = '{"v":1,"data":"'
    const suffix = '"}'
    const fill = 'x'.repeat(8192 - 'layout'.length - prefix.length - suffix.length)

    expect(store.put('account-a', 'layout', { data: fill, v: 1 })).not.toBe('too_large')
    expect(store.put('account-a', 'layout', { data: `${fill}x`, v: 1 })).toBe('too_large')
  })

  it('does not raise the account revision for identical content', () => {
    const store = makeStore()
    const onboarding = { dismissed: [], welcomed: false }

    expect(store.put('account-a', 'onboarding', onboarding)).toMatchObject({ rev: 1 })
    expect(store.put('account-a', 'onboarding', onboarding)).toMatchObject({
      changed: false,
      rev: 1,
    })
  })

  it('does not raise the account revision when only the key order differs', () => {
    const store = makeStore()
    const widget = { id: 'a', options: { one: 1, two: 2 }, type: 'clock' }
    const reordered = { type: 'clock', options: { two: 2, one: 1 }, id: 'a' } // eslint-disable-line perfectionist/sort-objects

    store.put('account-a', 'layout', { v: 1, widgets: [widget] })
    expect(store.put('account-a', 'layout', { v: 1, widgets: [reordered] })).toMatchObject({
      changed: false,
      rev: 1,
    })
    expect(
      store.put('account-a', 'layout', { v: 1, widgets: [widget, { ...widget, id: 'b' }] }),
    ).toMatchObject({ changed: true, rev: 2 })
    expect(
      store.put('account-a', 'layout', { v: 1, widgets: [{ ...widget, id: 'b' }, widget] }),
    ).toMatchObject({ changed: true, rev: 3 })
  })

  it('rejects unknown items and values outside the shared shape', () => {
    const store = makeStore()

    expect(store.put('account-a', 'not-an-item', {})).toBe('unknown_item')
    expect(store.put('account-a', 'settings', { clock: 'not settings' })).toBe('invalid')
  })

  it('keeps a background and favourites with everything in them, and refuses what is neither', () => {
    const store = makeStore()
    const background = { colour: '#123456', favouritesOnly: false, future: 1, kind: 'colour', v: 1 }
    const favourites = { future: 1, ids: ['a', 'b'], v: 1 }
    expect(store.put('account-a', 'background', background)).toMatchObject({ rev: 1 })
    expect(store.put('account-a', 'favourites', favourites)).toMatchObject({ rev: 2 })
    expect(store.get('account-a').items).toEqual({
      background: { v: 1, value: background },
      favourites: { v: 1, value: favourites },
    })
    expect(store.put('account-a', 'background', { colour: '#123456', v: 1 })).toBe('invalid')
    expect(store.put('account-a', 'background', { ...background, v: 2 })).toBe('invalid')
    expect(store.put('account-a', 'favourites', ['a'])).toBe('invalid')
    const ids = Array.from({ length: 303 }, () => 'x'.repeat(24))
    expect(store.put('account-a', 'favourites', { ids, v: 1 })).toBe('too_large')
    expect(store.getOne('account-a', 'favourites')).toEqual({ v: 1, value: favourites })
    expect(store.getOne('account-a', 'settings')).toBeUndefined()
    expect(store.getOne('account-a', 'toString')).toBeUndefined()
  })

  it('refuses a lower item version and leaves the stored version intact', () => {
    const store = makeStore()

    expect(store.put('account-a', 'layout', { v: 2, widgets: [] })).toMatchObject({
      changed: true,
      saved: { v: 2 },
    })
    expect(store.put('account-a', 'layout', { v: 1, widgets: [] })).toBe('older_version')
    expect(store.get('account-a').items.layout).toEqual({ v: 2, value: { v: 2, widgets: [] } })
  })

  it('keeps an opaque newer Layout unchanged until the server understands it', () => {
    const store = makeStore()
    const future = { future: true, v: 3, widgets: [] }
    expect(store.put('account-a', 'layout', future)).toMatchObject({ changed: true })
    expect(store.put('account-a', 'layout', { ...future, future: false })).toBe('older_version')
    expect(store.get('account-a').items.layout).toEqual({ v: 3, value: future })
  })

  it('updates account activity at most once an hour', () => {
    let now = new Date('2026-01-01T00:00:00.000Z')
    const db = new DatabaseSync(':memory:')
    databases.push(db)
    db.exec('CREATE TABLE user (id TEXT PRIMARY KEY)')
    db.prepare('INSERT INTO user (id) VALUES (?)').run('account-a')
    const store = new SettingsStore(db, { now: () => now })
    const lastUsed = () =>
      (
        db
          .prepare('SELECT last_used_at FROM settings_account WHERE user_id = ?')
          .get('account-a') as { last_used_at: number | null } | undefined
      )?.last_used_at

    store.touch('account-a', now)
    expect(lastUsed()).toBe(now.getTime())
    now = new Date(now.getTime() + 30 * 60 * 1000)
    store.touch('account-a', now)
    expect(lastUsed()).toBe(new Date('2026-01-01T00:00:00.000Z').getTime())
    now = new Date('2026-01-01T01:00:00.000Z')
    store.touch('account-a', now)
    expect(lastUsed()).toBe(now.getTime())
  })
})

describe('what an account remembers', () => {
  const layout = (name: string) => ({ v: 2, widgets: [{ id: name }] })
  const hash = (name: string) => contentHash(layout(name))
  /** A store with short words for the two kinds of send. */
  const makeMemory = () => {
    const db = new DatabaseSync(':memory:')
    databases.push(db)
    db.exec("CREATE TABLE user (id TEXT PRIMARY KEY); INSERT INTO user (id) VALUES ('a'), ('b')")
    const store = new SettingsStore(db, { now: () => new Date('2026-01-01T00:00:00.000Z') })
    const mark = (body: object) => readMark(body)!
    return {
      arrive: (name: string, more: object = {}) =>
        store.put('a', 'layout', layout(name), mark(more)),
      db,
      edit: (name: string, id: string, more: object = {}) =>
        store.put('a', 'layout', layout(name), mark({ edit: { id, ...more } })),
      now: () => (store.get('a').items.layout?.value as ReturnType<typeof layout>).widgets[0]?.id,
      store,
    }
  }

  it('refuses an arrival it has held before, and takes one with new content', () => {
    const { arrive, edit, now, store } = makeMemory()
    edit('one', 'e1')
    edit('two', 'e2')
    expect(arrive('one')).toBe('held_before')
    expect(now()).toBe('two')
    expect(store.get('a').rev).toBe(2)
    expect(arrive('three')).toMatchObject({ changed: true, rev: 3 })
    expect(arrive('three')).toMatchObject({ changed: false, rev: 3 })
  })

  it('takes an edit back to content it has held before', () => {
    const { edit, now } = makeMemory()
    edit('one', 'e1')
    edit('two', 'e2')
    expect(edit('one', 'e3')).toMatchObject({ changed: true, rev: 3 })
    expect(now()).toBe('one')
  })

  it('takes an edit once, however often it is sent', () => {
    const { edit, now } = makeMemory()
    edit('one', 'e1')
    expect(edit('one', 'e1')).toMatchObject({ changed: false, rev: 1 })
    edit('two', 'e2')
    expect(edit('one', 'e1')).toBe('already_taken')
    expect(now()).toBe('two')
  })

  it('counts an edit as taken when another device brought it since, and not when it was before', () => {
    const { arrive, edit, now } = makeMemory()
    edit('zero', 'e0')
    arrive('one')
    edit('two', 'e2')
    expect(edit('one', 'e1', { base: 1 })).toBe('already_taken')
    expect(now()).toBe('two')
    expect(edit('one', 'e3', { base: 3 })).toMatchObject({ changed: true })
    edit('two', 'e4')
    expect(edit('one', 'e5')).toMatchObject({ changed: true })
  })

  it('counts an edit made by another person apart as another edit, though it says the same', () => {
    const { edit, now } = makeMemory()
    edit('zero', 'e0')
    edit('one', 'apart')
    edit('two', 'e2')
    expect(edit('one', 'mine', { base: 1 })).toMatchObject({ changed: true })
    expect(now()).toBe('one')
  })

  it('refuses an arrival that an edit replaced before the account ever had it', () => {
    const { arrive, edit, now } = makeMemory()
    edit('two', 'e2', { replaced: [hash('one')] })
    expect(arrive('one')).toBe('held_before')
    expect(now()).toBe('two')
  })

  it('takes an arrival it has held when it came over the very content the account holds', () => {
    const { arrive, edit, now } = makeMemory()
    edit('on', 'e1')
    edit('off', 'e2')
    expect(arrive('on', { over: hash('on') })).toBe('held_before')
    expect(arrive('on', { over: hash('off') })).toMatchObject({ changed: true, rev: 3 })
    expect(now()).toBe('on')
  })

  it('says what it would do in a dry run, and does nothing', () => {
    const { arrive, edit, now, store } = makeMemory()
    edit('one', 'e1')
    edit('two', 'e2')
    expect(arrive('one', { dryRun: true })).toBe('held_before')
    expect(arrive('three', { dryRun: true })).toMatchObject({ changed: true })
    expect(now()).toBe('two')
    expect(store.get('a').rev).toBe(2)
    expect(arrive('three')).toMatchObject({ changed: true, rev: 3 })
  })

  it('knows content by what it says, not by the order of its keys or a version of 1', () => {
    const { store } = makeMemory()
    store.put('a', 'layout', { v: 1, widgets: [] })
    expect(store.put('a', 'layout', { widgets: [] })).toMatchObject({ changed: false, rev: 1 })
    store.put('a', 'layout', { v: 1, widgets: [1] })
    expect(store.put('a', 'layout', { widgets: [] })).toBe('held_before')
  })

  it('remembers the last 50 contents it held, and 50 more it never held, for each item', () => {
    const { arrive, db, edit } = makeMemory()
    for (let count = 0; count < 52; count += 1) edit(`held ${count}`, `h${count}`)
    // Typing does not push out what was held.
    const replaced = Array.from({ length: 50 }, (_, count) => hash(`typed ${count}`))
    edit('typed', 'typed', { replaced })
    edit('typed on', 'typed on', { replaced: [hash('typed more')] })
    expect(
      db.prepare('SELECT held, COUNT(*) AS count FROM settings_content GROUP BY held').all(),
    ).toEqual([
      { count: 50, held: 0 },
      { count: 50, held: 1 },
    ])
    expect(arrive('held 4')).toBe('held_before')
    expect(arrive('typed 1')).toBe('held_before')
    expect(arrive('typed 0')).toMatchObject({ changed: true })
    expect(arrive('held 3')).toMatchObject({ changed: true })
  })

  it('keeps no more than 500 edit ids for an item', () => {
    const { db, edit } = makeMemory()
    for (let count = 0; count < 502; count += 1) edit('one', `e${count}`)
    expect(db.prepare('SELECT COUNT(*) AS count FROM settings_edit').get()).toEqual({ count: 500 })
  })

  it('never turns onboarding away, which merges and may come back to what it was', () => {
    const { db, store } = makeMemory()
    const seen = (...dismissed: string[]) => ({ dismissed, welcomed: true })
    store.put('a', 'onboarding', seen('a', 'b'))
    store.put('a', 'onboarding', seen('b'))
    expect(store.put('a', 'onboarding', seen('a', 'b'))).toMatchObject({ changed: true, rev: 3 })
    expect(db.prepare('SELECT * FROM settings_content').all()).toEqual([])
  })

  it('remembers each account apart, and forgets with the account', () => {
    const { arrive, db, edit, store } = makeMemory()
    edit('one', 'e1')
    edit('two', 'e2')
    store.put('b', 'layout', layout('b'))
    expect(store.put('b', 'layout', layout('one'))).toMatchObject({ changed: true })
    expect(arrive('one')).toBe('held_before')
    db.exec("DELETE FROM user WHERE id = 'a'")
    for (const table of ['settings_content', 'settings_edit']) {
      expect(db.prepare(`SELECT * FROM ${table} WHERE user_id = 'a'`).all(), table).toEqual([])
    }
  })

  it.each([
    { edit: {} },
    { edit: { id: '' } },
    { edit: { id: 'x'.repeat(65) } },
    { edit: { base: -1, id: 'x' } },
    { edit: { id: 'x', replaced: ['not a hash'] } },
    { edit: { id: 'x', replaced: Array(51).fill('0'.repeat(64)) } },
    { over: 7 },
    { dryRun: 'yes' },
  ])('cannot read the mark %j', (body) => {
    expect(readMark(body)).toBeUndefined()
  })
})

describe('a database from before the server remembered contents', () => {
  // As the first server created it. Frozen: it is what may be deployed already.
  const FIRST_SCHEMA = `
    CREATE TABLE user (id TEXT PRIMARY KEY);
    CREATE TABLE settings_account (
      user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
      rev INTEGER NOT NULL DEFAULT 0,
      last_used_at INTEGER
    );
    CREATE TABLE settings_item (
      user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      item TEXT NOT NULL,
      v INTEGER NOT NULL,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, item)
    );
    INSERT INTO user VALUES ('person');
    INSERT INTO settings_account VALUES ('person', 7, 1000);
    INSERT INTO settings_item VALUES ('person', 'layout', 2, '{"widgets":[1],"v":2}', 1000);
    INSERT INTO settings_item VALUES ('person', 'onboarding', 1, '{"dismissed":["a"],"welcomed":true}', 1000);
  `
  const directories: string[] = []
  const oldDatabase = () => {
    const directory = mkdtempSync(join(tmpdir(), 'lander-old-'))
    directories.push(directory)
    const path = join(directory, 'lander.sqlite')
    const first = new DatabaseSync(path)
    first.exec(FIRST_SCHEMA)
    first.close()
    const db = openDatabase(path)
    databases.push(db)
    return db
  }
  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { force: true, recursive: true })
    }
  })

  it('opens with every item and revision as it was, and opens again', () => {
    const db = oldDatabase()
    const before = {
      icons: [],
      items: {
        layout: { v: 2, value: { v: 2, widgets: [1] } },
        onboarding: { v: 1, value: { dismissed: ['a'], welcomed: true } },
      },
      rev: 7,
    }
    expect(new SettingsStore(db).get('person')).toEqual(before)
    expect(new SettingsStore(db).get('person')).toEqual(before)
    expect(db.prepare('SELECT last_used_at FROM settings_account').get()).toEqual({
      last_used_at: 1000,
    })
  })

  it('takes icons, a background and favourites beside what is there', () => {
    const store = new SettingsStore(oldDatabase())
    const icon = { data: 'data:image/png;base64,YQ==', v: 1 }
    expect(store.put('person', 'icon:abcdefgh', icon)).toMatchObject({ changed: true, rev: 8 })
    expect(store.put('person', 'background', { kind: 'colour' })).toMatchObject({ rev: 9 })
    expect(store.put('person', 'favourites', { ids: ['a'] })).toMatchObject({ rev: 10 })
    const { icons, items } = store.get('person')
    expect(icons).toEqual(['icon:abcdefgh'])
    expect(Object.keys(items).sort()).toEqual(['background', 'favourites', 'layout', 'onboarding'])
  })

  it('remembers what the account held before the upgrade, from the first change on', () => {
    const store = new SettingsStore(oldDatabase())
    expect(store.put('person', 'layout', { v: 2, widgets: [1] })).toMatchObject({
      changed: false,
      rev: 7,
    })
    expect(store.put('person', 'layout', { v: 2, widgets: [2] })).toMatchObject({ rev: 8 })
    expect(store.put('person', 'layout', { v: 2, widgets: [1] })).toBe('held_before')
  })

  it('still works for the first server after a roll back, and after going forward again', () => {
    const db = oldDatabase()
    new SettingsStore(db).put('person', 'layout', { v: 2, widgets: [2] })
    // The first server's own write.
    db.exec(`
      UPDATE settings_item SET value = '{"v":2,"widgets":[3]}' WHERE item = 'layout';
      UPDATE settings_account SET rev = rev + 1;
    `)
    const store = new SettingsStore(db)
    expect(store.put('person', 'layout', { v: 2, widgets: [4] })).toMatchObject({ rev: 10 })
    expect(store.put('person', 'layout', { v: 2, widgets: [3] })).toBe('held_before')
    db.exec("DELETE FROM user WHERE id = 'person'")
    expect(db.prepare('SELECT * FROM settings_content').all()).toEqual([])
  })
})
