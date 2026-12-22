import { createFakeBookmarksPort } from '@/bookmarks/fake'
import type { BookmarkNode, BookmarksPort } from '@/bookmarks/types'
import type { WidgetSize } from '@/widgetSystem/definition'
import { WidgetBox } from '@/widgetSystem/WidgetBox'

import { createBookmarksDefinition } from './definition'

const STORY_ICON =
  'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"%3E%3Crect width="16" height="16" rx="3" fill="%235b7cfa"/%3E%3C/svg%3E'

export type StoryMode =
  'allow' | 'choose' | 'denied' | 'empty' | 'failed' | 'loading' | 'ready' | 'unsupported'

const tree: BookmarkNode[] = [
  {
    children: [
      {
        children: Array.from({ length: 18 }, (_, index) => ({
          id: `bookmark-${index}`,
          title: `Reading link ${index + 1}`,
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

function portFor(mode: StoryMode): BookmarksPort {
  const base = createFakeBookmarksPort({
    granted: !['allow', 'denied', 'unsupported'].includes(mode),
    supported: mode !== 'unsupported',
    tree,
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
  if (mode === 'empty') {
    return createFakeBookmarksPort({
      granted: true,
      tree: [
        {
          children: [
            { children: [], folderType: 'bookmarks-bar', id: 'bar', title: 'Bookmarks bar' },
          ],
          id: 'root',
          title: '',
        },
      ],
    })
  }
  return base
}

export function BookmarksStory({
  mode,
  openInNewTab = false,
  showFolderName = true,
  size,
}: {
  mode: StoryMode
  openInNewTab?: boolean
  showFolderName?: boolean
  size?: WidgetSize
}) {
  const definition = createBookmarksDefinition(portFor(mode), () => STORY_ICON)
  const options = {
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
      slot="top-left"
    />
  )
}
