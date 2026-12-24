import { describe, expect, it } from 'vitest'

import { DEFAULT_SETTINGS } from '@/settings/schema'

import type { Edit } from './edits'
import { syncedItems } from './items'
import { contents, isUnsent, planFirstSignIn, planPull } from './planning'
import { canon, content } from './shapes'

const DIM_OFF = { ...DEFAULT_SETTINGS, dim: false }
const font = (name: string) => ({ ...DEFAULT_SETTINGS, font: name })

const firstSignIn = (local: Record<string, unknown>, remote: Record<string, unknown>) =>
  planFirstSignIn(syncedItems, local, remote)
const pull = (
  local: Record<string, unknown>,
  remote: Record<string, unknown>,
  lastKnown: Record<string, unknown>,
) => planPull(syncedItems, local, remote, contents(lastKnown))

describe('canon and content', () => {
  it('canonicalizes object keys without changing array order', () => {
    const value = JSON.parse('{"z":1,"nested":{"y":2,"x":3},"a":[2,1]}')
    expect(canon(value)).toBe('{"a":[2,1],"nested":{"x":3,"y":2},"z":1}')
  })

  it('counts a missing version as version 1, and a higher one as a difference', () => {
    expect(content({ dim: true, v: 1 })).toBe(content({ dim: true }))
    expect(content({ dim: true, v: 2 })).not.toBe(content({ dim: true }))
  })
})

describe('planFirstSignIn', () => {
  it('takes this browser’s settings when the account has no copy', () => {
    expect(firstSignIn({ settings: DIM_OFF }, {})).toBe('upload')
  })

  it('recognizes a stored Layout as arranged', () => {
    expect(firstSignIn({ layout: { widgets: [] } }, {})).toBe('upload')
  })

  it('downloads an arranged account copy when this browser has nothing arranged', () => {
    expect(firstSignIn({}, { settings: DIM_OFF })).toBe('download')
  })

  it('treats v0.2.3 default settings as unarranged when their version is absent', () => {
    const legacyDefaults = Object.fromEntries(
      Object.entries(DEFAULT_SETTINGS).filter(([key]) => key !== 'v'),
    )

    expect(firstSignIn({ settings: legacyDefaults }, {})).toBe('nothing')
    expect(firstSignIn({ settings: legacyDefaults }, { layout: { v: 1, widgets: [] } })).toBe(
      'download',
    )
  })

  it('never counts onboarding as arranged, and never asks about it', () => {
    const onboarding = { dismissed: ['weather'], welcomed: true }
    expect(firstSignIn({ onboarding }, { settings: DIM_OFF })).toBe('download')
    expect(
      firstSignIn(
        { onboarding, settings: DIM_OFF },
        { onboarding: { dismissed: [], welcomed: false }, settings: DIM_OFF },
      ),
    ).toBe('nothing')
  })

  it('asks when both sides are arranged and differ in any item', () => {
    expect(firstSignIn({ settings: DIM_OFF }, { layout: { v: 2, widgets: [] } })).toBe('ask')
  })
})

describe('planPull', () => {
  it('pulls only remote values that changed since the last one known', () => {
    expect(
      pull(
        { layout: { widgets: [1] }, settings: { dim: false } },
        { layout: { widgets: [2] }, settings: { dim: true } },
        { layout: { widgets: [1] }, settings: { dim: false } },
      ),
    ).toEqual({ layout: { widgets: [2] }, settings: { dim: true } })
  })

  it('leaves out a remote change to an item that changed here too', () => {
    expect(
      pull({ settings: font('mine') }, { settings: font('theirs') }, { settings: font('old') }),
    ).toEqual({})
  })

  it('pulls nothing when the account still holds what was last known', () => {
    const known = { settings: { dim: true } }
    expect(pull({ settings: { dim: false } }, known, known)).toEqual({})
  })

  it('pulls an item this browser has none of, unless the account’s is the one already known', () => {
    const layout = { v: 2, widgets: [] }
    expect(pull({}, { layout }, {})).toEqual({ layout })
    expect(pull({}, { layout }, { layout })).toEqual({})
  })

  it('goes on to the items after an older one and after a merged one', () => {
    expect(
      pull(
        {
          layout: { v: 3 },
          onboarding: { dismissed: [], welcomed: true },
          settings: { dim: true },
        },
        {
          layout: { v: 2 },
          onboarding: { dismissed: ['a'], welcomed: true },
          settings: { dim: false },
        },
        { onboarding: { dismissed: [], welcomed: true }, settings: { dim: true } },
      ),
    ).toEqual({
      onboarding: { dismissed: ['a'], welcomed: true },
      settings: { dim: false },
    })
  })

  it('goes on to the items after an equal one', () => {
    expect(
      pull(
        { onboarding: { dismissed: [], welcomed: true }, settings: { dim: true } },
        { onboarding: { dismissed: [], welcomed: true }, settings: { dim: false } },
        { settings: { dim: true } },
      ),
    ).toEqual({ settings: { dim: false } })
  })

  it('merges onboarding that changed on both sides, and leaves it when nothing is gained', () => {
    const known = { onboarding: { dismissed: [], welcomed: false } }
    expect(
      pull(
        { onboarding: { dismissed: ['here'], welcomed: false } },
        { onboarding: { dismissed: ['there'], welcomed: true } },
        known,
      ),
    ).toEqual({ onboarding: { dismissed: ['here', 'there'], welcomed: true } })
    expect(
      pull(
        { onboarding: { dismissed: ['here'], welcomed: true } },
        { onboarding: { dismissed: [], welcomed: true } },
        known,
      ),
    ).toEqual({})
  })

  it('keeps an unknown onboarding field from the side that changed last', () => {
    const known = { onboarding: { dismissed: [], future: 'old', welcomed: true } }
    const remote = { onboarding: { dismissed: ['a'], future: 'theirs', welcomed: true } }
    expect(pull(known, remote, known)).toEqual(remote)
    expect(
      pull({ onboarding: { dismissed: [], future: 'mine', welcomed: true } }, remote, known),
    ).toEqual({ onboarding: { dismissed: ['a'], future: 'mine', welcomed: true } })
  })

  it('keeps a newer local item when the remote item has an older version', () => {
    const local = { settings: { v: 2, value: 'local' } }
    expect(pull(local, { settings: { v: 1, value: 'remote' } }, local)).toEqual({})
  })

  it('pulls a higher-version remote item even when local content changed', () => {
    expect(
      pull(
        { settings: { v: 1, value: 'local edit' } },
        { settings: { v: 2, value: 'server' } },
        { settings: { v: 1, value: 'last synced' } },
      ),
    ).toEqual({ settings: { v: 2, value: 'server' } })
  })

  it.each([2.5, 2 ** 53, '2', Number.NaN])(
    'does not take a version of %j for a higher one',
    (v) => {
      expect(
        pull(
          { settings: font('local edit') },
          { settings: { ...font('server'), v } },
          { settings: font('last synced') },
        ),
      ).toEqual({})
    },
  )
})

describe('what cannot be read, and what is drawn the same', () => {
  /** As 0.1.1 stored them, which this version draws as the defaults. */
  const flat = { favouriteSites: [], frequency: 'daily' }
  const withoutWeather = Object.fromEntries(
    Object.entries(DEFAULT_SETTINGS).filter(([key]) => key !== 'weather'),
  )

  it.each([
    ['settings of 0.1.1', flat],
    ['settings with no weather', withoutWeather],
  ])('raises no question for %s, which are drawn as the defaults', (_name, settings) => {
    const layout = { v: 2, widgets: [] }
    expect(firstSignIn({ settings }, {})).toBe('nothing')
    expect(firstSignIn({ settings }, { layout, settings: DIM_OFF })).toBe('download')
    expect(firstSignIn({ layout, settings }, { layout, settings: DEFAULT_SETTINGS })).toBe(
      'nothing',
    )
    expect(firstSignIn({ layout, settings }, { layout })).toBe('nothing')
    expect(firstSignIn({ layout, settings }, { layout, settings: DIM_OFF })).toBe('ask')
  })

  it('takes the account’s in place of settings that can never be sent', () => {
    expect(pull({ settings: flat }, { settings: DIM_OFF }, {})).toEqual({ settings: DIM_OFF })
    expect(pull({ settings: flat }, { settings: DIM_OFF }, { settings: DEFAULT_SETTINGS })).toEqual(
      { settings: DIM_OFF },
    )
  })
})

describe('an edit', () => {
  const settings = syncedItems.item('settings')!
  const edit = (value: unknown, replaced: string[] = []): Edit => ({
    at: 0,
    content: content(value),
    email: 'person@example.com',
    id: 'edit',
    replaced,
    v: 1,
  })

  it('stays when it goes back to what was last known, if something was saved in between', () => {
    const local = { settings: DEFAULT_SETTINGS }
    const remote = { settings: DIM_OFF }
    const plan = (replaced: string[]) =>
      planPull(syncedItems, local, remote, contents(local), {
        settings: edit(DEFAULT_SETTINGS, replaced),
      })
    expect(plan(['hash'])).toEqual({})
    expect(plan([])).toEqual(remote)
  })

  it('is sent for the same reason, and says nothing of another value', () => {
    const known = content(DEFAULT_SETTINGS)
    const back = edit(DEFAULT_SETTINGS, ['hash'])
    expect(isUnsent(settings, DEFAULT_SETTINGS, { edit: back, known })).toBe(true)
    expect(isUnsent(settings, DEFAULT_SETTINGS, { edit: edit(DEFAULT_SETTINGS), known })).toBe(
      false,
    )
    expect(isUnsent(settings, DEFAULT_SETTINGS, { edit: edit(DIM_OFF, ['hash']), known })).toBe(
      false,
    )
  })
})

describe('isUnsent', () => {
  const settings = syncedItems.item('settings')!
  const changed = { ...DEFAULT_SETTINGS, dim: false }

  it('is true for content the account is not known to hold', () => {
    expect(
      isUnsent(settings, changed, { known: content(DEFAULT_SETTINGS), refused: undefined }),
    ).toBe(true)
    expect(isUnsent(settings, changed, { known: undefined, refused: undefined })).toBe(true)
  })

  it('is false for what the account holds, or refused', () => {
    expect(isUnsent(settings, changed, { known: content(changed), refused: undefined })).toBe(false)
    expect(isUnsent(settings, changed, { known: undefined, refused: content(changed) })).toBe(false)
  })

  it('is false for the defaults when the account has no settings, and true to go back to them', () => {
    expect(isUnsent(settings, DEFAULT_SETTINGS, { known: undefined, refused: undefined })).toBe(
      false,
    )
    expect(
      isUnsent(settings, DEFAULT_SETTINGS, { known: content(changed), refused: undefined }),
    ).toBe(true)
  })

  it('is false for a newer version than is known here, and for one older than the account’s', () => {
    expect(isUnsent(settings, { ...changed, v: 2 }, { known: undefined, refused: undefined })).toBe(
      false,
    )
    expect(
      isUnsent(settings, changed, { known: content({ ...changed, v: 2 }), refused: undefined }),
    ).toBe(false)
  })
})
