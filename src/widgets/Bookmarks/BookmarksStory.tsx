import { createFakeBookmarksPort } from '@/bookmarks/fake'
import type { BookmarkNode, BookmarksPort } from '@/bookmarks/types'
import type { Slot } from '@/layout/slots'
import type { WidgetSize } from '@/widgetSystem/definition'
import { WidgetBox } from '@/widgetSystem/WidgetBox'

import { type BookmarksOptions, createBookmarksDefinition } from './definition'

const STORY_ICON =
  'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"%3E%3Crect width="16" height="16" rx="3" fill="%235b7cfa"/%3E%3C/svg%3E'

export type StoryMode =
  'allow' | 'choose' | 'denied' | 'empty' | 'failed' | 'loading' | 'ready' | 'unsupported'

const TITLES = ['Mail', 'Calendar', 'The Guardian', 'Hacker News', 'Reading list', 'MDN Web Docs']

/** A bookmarks bar with so many sites on it, one of them with a title too long for its line. */
const treeOf = (count: number): BookmarkNode[] => [
  {
    children: [
      {
        children: Array.from({ length: count }, (_, index) => ({
          id: `bookmark-${index}`,
          title:
            index === 2
              ? 'A long title, which is cut short where the line ends'
              : `${TITLES[index % TITLES.length]} ${index + 1}`,
          url: `https://example.com/${index + 1}`,
        })),
        folderType: 'bookmarks-bar',
        id: 'bar',
        title: 'Bookmarks bar',
      },
    ],
    id: 'root',
    title: '',
  },
]

function portFor(mode: StoryMode, count: number): BookmarksPort {
  const base = createFakeBookmarksPort({
    granted: !['allow', 'denied', 'unsupported'].includes(mode),
    supported: mode !== 'unsupported',
    tree: treeOf(mode === 'empty' ? 0 : count),
  })
  if (mode === 'denied') return { ...base, request: async () => false }
  if (mode === 'loading') return { ...base, read: () => new Promise(() => {}) }
  if (mode === 'failed')
    return {
      ...base,
      read: async () => {
        throw new Error('read failed')
      },
    }
  return base
}

export function BookmarksStory({
  atMost = '8',
  count = 18,
  mode,
  openInNewTab = false,
  showFolderName = true,
  size,
  slot = 'top-left',
}: {
  atMost?: BookmarksOptions['atMost']
  count?: number
  mode: StoryMode
  openInNewTab?: boolean
  showFolderName?: boolean
  size?: WidgetSize
  slot?: Slot
}) {
  const definition = createBookmarksDefinition(portFor(mode, count), () => STORY_ICON)
  const options = {
    atMost,
    folder: mode === 'choose' ? JSON.stringify({ id: 'another-profile', title: 'Reading' }) : 'bar',
    openInNewTab,
    showFolderName,
  }
  return (
    <WidgetBox
      definition={definition}
      options={options}
      page={{ hour12: false }}
      size={size}
      slot={slot}
    />
  )
}
