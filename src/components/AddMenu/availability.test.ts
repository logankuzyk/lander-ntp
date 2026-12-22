import { describe, expect, it } from 'vitest'

import { createFakeBookmarksPort } from '@/bookmarks/fake'
import { checkLayout } from '@/layout/slots'
import type { Layout } from '@/layout/slots'
import { createBookmarksDefinition } from '@/widgets/Bookmarks/definition'

import { itemState } from './availability'

describe('the Add menu availability', () => {
  it('keeps Bookmarks unavailable with the browser support reason', () => {
    const definition = createBookmarksDefinition(createFakeBookmarksPort({ supported: false }))
    const layout: Layout = { extra: {}, readOnly: false, widgets: [] }

    expect(
      itemState(
        { layout, readOnly: false },
        definition.type,
        definition.name,
        null,
        definition.unavailable?.() ?? null,
      ),
    ).toEqual({
      available: false,
      reason: "Bookmarks aren't available in this browser",
    })
  })

  it('gives an item its no-room reason when no Slot has room for it', () => {
    const layout = checkLayout({ v: 2, widgets: [] })
    const roomFor = (type: string) => (_slot: unknown, widget: { type: string }) =>
      widget.type === type

    expect(itemState({ layout }, 'bookmarks', 'Bookmarks', null, null, roomFor('clock'))).toEqual({
      available: false,
      reason: 'There is no room for a Bookmarks.',
    })
    expect(itemState({ layout }, 'clock', 'Clock', null, null, roomFor('clock'))).toEqual({
      available: true,
    })
  })
})
