import { describe, expect, it } from 'vitest'

import { DEFAULT_SETTINGS } from '@/settings/schema'

import { syncedItems } from './items'
import { canon, content, contents, isUnsent, planFirstSignIn, planPull } from './planning'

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
    expect(firstSignIn({ settings: { clock: { enabled: true }, v: 1 } }, {})).toBe('upload')
  })

  it('recognizes a stored Layout as arranged', () => {
    expect(firstSignIn({ layout: { widgets: [] } }, {})).toBe('upload')
  })

  it('downloads an arranged account copy when this browser has nothing arranged', () => {
    expect(firstSignIn({}, { settings: { dim: false } })).toBe('download')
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
    expect(firstSignIn({ onboarding }, { settings: { dim: false } })).toBe('download')
    expect(
      firstSignIn(
        { onboarding, settings: { dim: false } },
        { onboarding: { dismissed: [], welcomed: false }, settings: { dim: false } },
      ),
    ).toBe('nothing')
  })

  it('asks when both sides are arranged and differ in any item', () => {
    expect(firstSignIn({ settings: { dim: false } }, { layout: { v: 2, widgets: [] } })).toBe('ask')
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
      pull({ settings: { font: 'mine' } }, { settings: { font: 'theirs' } }, { settings: {} }),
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
          { settings: { value: 'local edit' } },
          { settings: { v, value: 'server' } },
          { settings: { value: 'last synced' } },
        ),
      ).toEqual({})
    },
  )
})

describe('isUnsent', () => {
  const settings = syncedItems.item('settings')!
  const changed = { ...DEFAULT_SETTINGS, dim: false }

  it('is true for content the account is not known to hold', () => {
    expect(isUnsent(settings, changed, content(DEFAULT_SETTINGS), undefined)).toBe(true)
    expect(isUnsent(settings, changed, undefined, undefined)).toBe(true)
  })

  it('is false for what the account holds, or refused', () => {
    expect(isUnsent(settings, changed, content(changed), undefined)).toBe(false)
    expect(isUnsent(settings, changed, undefined, content(changed))).toBe(false)
  })

  it('is false for the defaults when the account has no settings, and true to go back to them', () => {
    expect(isUnsent(settings, DEFAULT_SETTINGS, undefined, undefined)).toBe(false)
    expect(isUnsent(settings, DEFAULT_SETTINGS, content(changed), undefined)).toBe(true)
  })

  it('is false for a newer version than is known here, and for one older than the account’s', () => {
    expect(isUnsent(settings, { ...changed, v: 2 }, undefined, undefined)).toBe(false)
    expect(isUnsent(settings, changed, content({ ...changed, v: 2 }), undefined)).toBe(false)
  })
})
