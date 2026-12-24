import type { CSSProperties } from 'preact'

import type { BookmarkReading } from '@/bookmarks/types'
import { QuickDialTile } from '@/quickDial/QuickDialTile'
import type { WidgetViewProps } from '@/widgetSystem/definition'

import type { BookmarksOptions } from './definition'

/** How many sites are one under the other before the next goes at the top of a new column. */
const COLUMN = 8

type Props = Pick<WidgetViewProps<BookmarksOptions, BookmarkReading>, 'options' | 'reading'> & {
  iconUrl?: (host: string) => string
}

/** A folder's sites, one to a line, down and then across. */
export function Bookmarks({ iconUrl, options, reading }: Props) {
  const most = options.atMost === 'all' ? reading.items.length : Number(options.atMost)
  const items = reading.items.slice(0, most)
  return (
    <section aria-label="Bookmarks" class="bookmarks">
      {options.showFolderName && <h2 class="bookmarks__folder">{reading.folderTitle}</h2>}
      {items.length === 0 ? (
        <p class="bookmarks__empty">This folder is empty</p>
      ) : (
        <ul
          class="bookmarks__items"
          style={{ '--bookmarks-rows': Math.min(COLUMN, items.length) } as CSSProperties}
        >
          {items.map((item) => (
            <li class="bookmarks__item" key={item.id}>
              <QuickDialTile
                iconUrl={iconUrl}
                label={item.title}
                newTab={options.openInNewTab}
                rel="noopener noreferrer"
                title={item.url}
                url={item.url}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
