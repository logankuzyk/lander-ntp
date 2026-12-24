import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { pruneIcons, releaseIcon, UNUSED_MS, unusedSince } from './unusedIcons'

const ICON = { data: 'data:image/webp;base64,YQ==', v: 1 }
const layoutWith = (...icons: string[]) => ({
  v: 2,
  widgets: icons.map((icon) => ({
    id: `dial-${icon}`,
    options: { icon },
    slot: 'bottom-centre',
    type: 'quick-dial',
  })),
})
const icons = async () =>
  Object.keys(await fakeBrowser.storage.sync.get(null))
    .filter((key) => key.startsWith('icon:'))
    .sort()

beforeEach(() => void fakeBrowser.reset())

describe('releaseIcon', () => {
  it('deletes an icon the stored Layout does not name, and no other', async () => {
    await fakeBrowser.storage.sync.set({
      'icon:kept0000': ICON,
      'icon:old00000': ICON,
      layout: layoutWith('kept0000'),
    })
    await releaseIcon('old00000')
    await releaseIcon('kept0000')
    expect(await icons()).toEqual(['icon:kept0000'])
  })
})

describe('with an account', () => {
  const NOW = 1_800_000_000_000
  /** What the account sync remembers of the account's Layout. */
  const account = (layout: object, more: object = {}) =>
    fakeBrowser.storage.local.set({
      sync: {
        email: 'person@example.com',
        known: { layout: JSON.stringify(layout) },
        refused: {},
        v: 1,
        ...more,
      },
    })

  it.each([
    ['last known', () => account(layoutWith('old00000'))],
    [
      'on its way',
      () => account(layoutWith(), { arriving: JSON.stringify(layoutWith('old00000')) }),
    ],
  ])('keeps an icon that the account’s Layout names, %s, however long unused', async (_, set) => {
    await fakeBrowser.storage.sync.set({ 'icon:old00000': ICON, layout: layoutWith() })
    await set()
    await releaseIcon('old00000')
    await pruneIcons(NOW)
    await pruneIcons(NOW + 5 * UNUSED_MS)
    expect(await icons()).toEqual(['icon:old00000'])
  })

  it('deletes one that was let go of as soon as the account’s Layout does not name it', async () => {
    await fakeBrowser.storage.sync.set({ 'icon:old00000': ICON, layout: layoutWith() })
    await account(layoutWith('old00000'))
    await releaseIcon('old00000')
    await pruneIcons(NOW)
    // The change has been sent.
    await account(layoutWith())
    await pruneIcons(NOW)
    expect(await icons()).toEqual([])
    expect(await unusedSince.getValue()).toEqual({})
  })

  it('forgets that one was let go of once the Layout names it again', async () => {
    await fakeBrowser.storage.sync.set({ 'icon:old00000': ICON, layout: layoutWith() })
    await account(layoutWith('old00000'))
    await releaseIcon('old00000')
    await fakeBrowser.storage.sync.set({ layout: layoutWith('old00000') })
    await pruneIcons(NOW)
    await fakeBrowser.storage.sync.set({ layout: layoutWith() })
    await account(layoutWith())
    await pruneIcons(NOW)
    expect(await icons()).toEqual(['icon:old00000'])
  })

  it('counts the day of one that was never let go of from when the account stops naming it', async () => {
    await fakeBrowser.storage.sync.set({ 'icon:old00000': ICON, layout: layoutWith() })
    await account(layoutWith('old00000'))
    await pruneIcons(NOW)
    await account(layoutWith())
    await pruneIcons(NOW + 2 * UNUSED_MS)
    expect(await icons()).toEqual(['icon:old00000'])
    await pruneIcons(NOW + 3 * UNUSED_MS)
    expect(await icons()).toEqual([])
  })
})

describe('pruneIcons', () => {
  const NOW = 1_800_000_000_000

  it('deletes an icon once it has gone unused for a day, and leaves the used ones', async () => {
    await fakeBrowser.storage.sync.set({
      'icon:orphan00': ICON,
      'icon:used0000': ICON,
      layout: layoutWith('used0000'),
    })
    await pruneIcons(NOW)
    await pruneIcons(NOW + UNUSED_MS - 1)
    expect(await icons()).toEqual(['icon:orphan00', 'icon:used0000'])
    await pruneIcons(NOW + UNUSED_MS)
    expect(await icons()).toEqual(['icon:used0000'])
    expect(await unusedSince.getValue()).toEqual({})
  })

  it('starts the day again for an icon that was used in between', async () => {
    await fakeBrowser.storage.sync.set({ 'icon:back0000': ICON, layout: layoutWith() })
    await pruneIcons(NOW)
    await fakeBrowser.storage.sync.set({ layout: layoutWith('back0000') })
    await pruneIcons(NOW + 1000)
    await fakeBrowser.storage.sync.set({ layout: layoutWith() })
    await pruneIcons(NOW + UNUSED_MS)
    expect(await icons()).toEqual(['icon:back0000'])
  })

  it('keeps an icon that a Layout saved in the meantime names', async () => {
    await fakeBrowser.storage.sync.set({ 'icon:back0000': ICON, 'icon:orphan00': ICON })
    await pruneIcons(NOW)
    vi.spyOn(unusedSince, 'getValue').mockImplementationOnce(async () => {
      await fakeBrowser.storage.sync.set({ layout: layoutWith('back0000') })
      return { back0000: NOW, orphan00: NOW }
    })
    await pruneIcons(NOW + UNUSED_MS)
    expect(await icons()).toEqual(['icon:back0000'])
  })

  it('counts from now when the clock has gone back', async () => {
    await fakeBrowser.storage.sync.set({ 'icon:orphan00': ICON })
    await pruneIcons(NOW + 5 * UNUSED_MS)
    await pruneIcons(NOW)
    await pruneIcons(NOW + UNUSED_MS)
    expect(await icons()).toEqual([])
  })

  it('writes nothing when there is nothing unused', async () => {
    await fakeBrowser.storage.sync.set({ 'icon:used0000': ICON, layout: layoutWith('used0000') })
    await pruneIcons(NOW)
    expect(await fakeBrowser.storage.local.get(null)).toEqual({})
  })
})
