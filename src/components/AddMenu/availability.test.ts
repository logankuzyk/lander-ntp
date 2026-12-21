import { describe, expect, it } from 'vitest'

import { createFakeBookmarksPort } from '@/bookmarks/fake'
import { checkLayout } from '@/layout/check'
import type { Layout } from '@/layout/types'
import { createBookmarksDefinition } from '@/widgets/Bookmarks/definition'

import { itemState } from './availability'

describe('the Add menu availability', () => {
  it('keeps Bookmarks unavailable with the browser support reason', () => {
    const definition = createBookmarksDefinition(createFakeBookmarksPort({ supported: false }))
    const layout: Layout = { extra: {}, widgets: [] }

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

  it('gives an item its no-room reason when neither Medium nor Small can be placed', () => {
    const layout = checkLayout({
      v: 1,
      widgets: [
        { col: 1, h: 4, id: 'clock000', options: {}, row: 1, type: 'clock', w: 8 },
        { col: 9, h: 4, id: 'clock001', options: {}, row: 1, type: 'clock', w: 4 },
        { col: 1, h: 4, id: 'clock002', options: {}, row: 5, type: 'clock', w: 8 },
        { col: 9, h: 4, id: 'clock003', options: {}, row: 5, type: 'clock', w: 4 },
      ],
    })

    expect(itemState({ layout, readOnly: false }, 'bookmarks', 'Bookmarks', null)).toEqual({
      available: false,
      reason: 'There is no room for a Bookmarks.',
    })
  })
})
