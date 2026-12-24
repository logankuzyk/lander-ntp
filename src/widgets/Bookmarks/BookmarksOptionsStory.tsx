import { useEffect } from 'preact/hooks'

import { createFakeBookmarksPort } from '@/bookmarks/fake'
import type { Layout, PlacedWidget } from '@/layout/slots'
import { OptionsPopoverProvider, useOptionsPopover } from '@/widgetSystem/useOptionsPopover'
import { WidgetBox } from '@/widgetSystem/WidgetBox'

import { createBookmarksDefinition } from './definition'

const options = {
  folder: JSON.stringify({ id: 'from-another-device', title: 'Reading' }),
  openInNewTab: false,
  showFolderName: true,
}

function OpenBookmarksOptions() {
  const { open } = useOptionsPopover()
  useEffect(() => open('bookmarks-story'), [open])
  return null
}

export function BookmarksOptionsStory({ folderMissing = false }: { folderMissing?: boolean }) {
  const port = createFakeBookmarksPort({
    granted: true,
    tree: [
      {
        children: folderMissing
          ? []
          : [{ children: [], id: 'from-another-device', title: 'Reading' }],
        id: 'root',
        title: '',
      },
    ],
  })
  const definition = createBookmarksDefinition(port)
  const placed: PlacedWidget = {
    id: 'bookmarks-story',
    options,

    slot: 'middle-centre',
    type: 'bookmarks',
  }
  const layout: Layout = {
    extra: {},
    readOnly: false,
    widgets: [{ definition, kind: 'known', options, placed }],
  }
  const page = { hour12: false }
  return (
    <div>
      <OptionsPopoverProvider
        commit={() => undefined}
        layout={layout}
        loaded
        onOpen={() => undefined}
        onPageValueChange={() => undefined}
        otherOpen={false}
        page={page}
      >
        <OpenBookmarksOptions />
        <WidgetBox
          definition={definition}
          id={placed.id}
          options={options}
          page={page}
          slot="middle-centre"
        />
      </OptionsPopoverProvider>
    </div>
  )
}
