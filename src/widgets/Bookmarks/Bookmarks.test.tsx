import { act, fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createFakeBookmarksPort } from '@/bookmarks/fake'
import { EditModeProvider, useEditMode } from '@/components/EditMode/useEditMode'
import { rule } from '@/test/styles'
import { OptionsPopover } from '@/widgetSystem/OptionsPopover'
import { WidgetBox } from '@/widgetSystem/WidgetBox'

import { createBookmarksDefinition } from './definition'

const PAGE = { hour12: false }
const TREE = [
  {
    children: [
      {
        children: [
          { id: 'one', title: 'One bookmark', url: 'https://example.com/one' },
          { id: 'two', title: 'Two bookmark', url: 'https://example.com/two' },
        ],
        folderType: 'bookmarks-bar',
        id: 'bar',
        title: 'Bookmarks bar',
      },
      { children: [], id: 'reading', title: 'Reading' },
    ],
    id: 'root',
    title: '',
  },
]

beforeEach(() => {
  vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false)
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('the Bookmarks Widget', () => {
  it('declares its three sizes for the Grid', () => {
    const definition = createBookmarksDefinition(createFakeBookmarksPort())
    expect(definition.sizes).toEqual({
      L: { h: 4, w: 4 },
      M: { h: 4, w: 2 },
      S: { h: 2, w: 2 },
    })
  })

  it('shows the stored folder name as soon as its options open', () => {
    const port = createFakeBookmarksPort({ granted: true, tree: TREE })
    render(
      <OptionsPopover
        box={() => null}
        definition={createBookmarksDefinition(port)}
        name="Bookmarks, Reading"
        onChange={() => undefined}
        onClose={() => undefined}
        onPageValueChange={() => undefined}
        options={{
          folder: JSON.stringify({ id: 'reading', title: 'Reading' }),
          openInNewTab: false,
          showFolderName: true,
        }}
        page={PAGE}
      />,
    )

    expect(screen.getByRole('combobox', { name: 'Folder' }).textContent).toContain('Reading')
  })

  it('shows the portable Bookmarks bar name before loading choices', () => {
    const port = createFakeBookmarksPort({ granted: true, tree: TREE })
    render(
      <OptionsPopover
        box={() => null}
        definition={createBookmarksDefinition(port)}
        name="Bookmarks, Bookmarks bar"
        onChange={() => undefined}
        onClose={() => undefined}
        onPageValueChange={() => undefined}
        options={{ folder: 'bar', openInNewTab: false, showFolderName: true }}
        page={PAGE}
      />,
    )

    expect(screen.getByRole('combobox', { name: 'Folder' }).textContent).toContain('Bookmarks bar')
  })

  it('labels a saved folder missing from this device in its options', async () => {
    const port = createFakeBookmarksPort({ granted: true, tree: TREE })
    render(
      <OptionsPopover
        box={() => null}
        definition={createBookmarksDefinition(port)}
        name="Bookmarks, Reading"
        onChange={() => undefined}
        onClose={() => undefined}
        onPageValueChange={() => undefined}
        options={{
          folder: JSON.stringify({ id: 'gone', title: 'Reading' }),
          openInNewTab: false,
          showFolderName: true,
        }}
        page={PAGE}
      />,
    )

    fireEvent.click(screen.getByRole('combobox', { name: 'Folder' }))

    expect(await screen.findByRole('option', { name: 'Reading (folder missing)' })).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'Folder' }).textContent).toContain(
      'Reading (folder missing)',
    )
  })

  it('shows a deleted folder without a saved title as missing in the folder choices', async () => {
    const port = createFakeBookmarksPort({ granted: true, tree: TREE })
    render(
      <OptionsPopover
        box={() => null}
        definition={createBookmarksDefinition(port)}
        name="Bookmarks"
        onChange={() => undefined}
        onClose={() => undefined}
        onPageValueChange={() => undefined}
        options={{ folder: 'gone', openInNewTab: false, showFolderName: true }}
        page={PAGE}
      />,
    )

    fireEvent.click(screen.getByRole('combobox', { name: 'Folder' }))

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Folder' }).textContent).toContain(
        'Folder missing',
      ),
    )
    expect(await screen.findByRole('option', { name: 'Folder missing' })).toBeTruthy()
  })

  it('lists the portable Bookmarks bar once, without a device-specific bar choice', async () => {
    const port = createFakeBookmarksPort({
      granted: true,
      tree: [
        {
          children: [
            {
              children: [{ children: [], id: 'reading', title: 'Reading' }],
              folderType: 'bookmarks-bar',
              id: 'bar-device-id',
              title: 'Bookmarks bar',
            },
          ],
          id: 'root',
          title: '',
        },
      ],
    })
    const [folderOption] = createBookmarksDefinition(port).options
    if (folderOption?.control !== 'pick') throw new Error('Folder is a pick option')

    const choices = await folderOption.load()

    expect(choices.filter(({ value }) => value === 'bar')).toEqual([
      { label: 'Bookmarks bar', value: 'bar' },
    ])
    expect(
      choices.some(
        ({ value }) => value === JSON.stringify({ id: 'bar-device-id', title: 'Bookmarks bar' }),
      ),
    ).toBe(false)
    expect(choices.map(({ label }) => label)).toContain('Reading')
  })

  it('draws links in rows before columns and uses the URL as their title', async () => {
    const port = createFakeBookmarksPort({ granted: true, tree: TREE })
    render(
      <WidgetBox
        definition={createBookmarksDefinition(port)}
        options={{ folder: 'bar', openInNewTab: false, showFolderName: true }}
        page={PAGE}
        slot="middle-centre"
      />,
    )

    const links = await screen.findAllByRole('link')
    expect(links.map((link) => link.textContent)).toEqual(['One bookmark', 'Two bookmark'])
    expect(links[0]?.getAttribute('title')).toBe('https://example.com/one')
    expect(links[0]?.hasAttribute('target')).toBe(false)
    expect(document.querySelector('.bookmarks__items')?.getAttribute('style')).toContain(
      '--bookmarks-columns: 1; --bookmarks-rows: 7',
    )
    expect(screen.getByText('Bookmarks bar')).toBeTruthy()
  })

  it('fits its list to the WidgetBox and sizes each tile from its own box', async () => {
    const port = createFakeBookmarksPort({
      granted: true,
      tree: [
        {
          children: [
            {
              children: [
                { id: 'one', title: 'One bookmark', url: 'https://example.com/one' },
                { id: 'two', title: 'Two bookmark', url: 'https://example.com/two' },
                { id: 'three', title: 'Three bookmark', url: 'https://example.com/three' },
                { id: 'four', title: 'Four bookmark', url: 'https://example.com/four' },
                { id: 'five', title: 'Five bookmark', url: 'https://example.com/five' },
                { id: 'six', title: 'Six bookmark', url: 'https://example.com/six' },
                { id: 'seven', title: 'Seven bookmark', url: 'https://example.com/seven' },
                { id: 'eight', title: 'Eight bookmark', url: 'https://example.com/eight' },
              ],
              folderType: 'bookmarks-bar',
              id: 'bar',
              title: 'Bookmarks bar',
            },
          ],
          id: 'root',
          title: '',
        },
      ],
    })
    render(
      <WidgetBox
        definition={createBookmarksDefinition(port)}
        options={{ folder: 'bar', openInNewTab: false, showFolderName: true }}
        page={PAGE}
        slot="middle-centre"
      />,
    )

    expect(await screen.findAllByRole('link')).toHaveLength(6)
    expect(screen.getByText('+2 more')).toBeTruthy()
    expect(document.querySelector('.bookmarks__tile')).toBeTruthy()
    expect(rule('.bookmarks')).not.toContain('height: 100%')
    expect(rule('.bookmarks')).toContain('position: absolute')
    expect(rule('.bookmarks')).toContain('inset: 0')
    expect(rule('.bookmarks__tile')).toContain('container-type: size')
    expect(rule('.bookmarks__tile .quick-dial')).toContain('width: 100%')
    expect(rule('.bookmarks__tile .quick-dial')).toContain('height: 100%')
    expect(rule('.bookmarks__tile .quick-dial')).toContain('font-size: clamp(10px, 33cqh, 22px)')
    expect(rule('.widget-box')).toContain('position: relative')
  })

  it('draws each bookmark with the icon tile and label style', async () => {
    const port = createFakeBookmarksPort({ granted: true, tree: TREE })
    render(
      <WidgetBox
        definition={createBookmarksDefinition(port)}
        options={{ folder: 'bar', openInNewTab: false, showFolderName: false }}
        page={PAGE}
        slot="middle-centre"
      />,
    )

    const link = await screen.findByRole('link', { name: 'One bookmark' })
    expect(link.classList.contains('quick-dial')).toBe(true)
    expect(link.querySelector('.quick-dial__icon img')?.getAttribute('src')).toBe(
      'https://example.com/favicon.ico',
    )
    expect(link.querySelector('.quick-dial__label')?.textContent).toBe('One bookmark')
  })

  it('draws a letter tile when a site icon had already failed before the tile mounted', async () => {
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true)
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(0)
    const port = createFakeBookmarksPort({ granted: true, tree: TREE })
    render(
      <WidgetBox
        definition={createBookmarksDefinition(port)}
        options={{ folder: 'bar', openInNewTab: false, showFolderName: false }}
        page={PAGE}
        slot="middle-centre"
      />,
    )

    const link = await screen.findByRole('link', { name: 'One bookmark' })
    await waitFor(() => expect(link.classList.contains('quick-dial--failed')).toBe(true))
    expect(link.querySelector('.quick-dial__icon img')).toBeNull()
    expect(link.querySelector('.quick-dial__icon')?.textContent).toBe('E')
  })

  it('opens links in a new tab when that option is on', async () => {
    const port = createFakeBookmarksPort({ granted: true, tree: TREE })
    render(
      <WidgetBox
        definition={createBookmarksDefinition(port)}
        options={{ folder: 'bar', openInNewTab: true, showFolderName: false }}
        page={PAGE}
        slot="middle-centre"
      />,
    )

    await waitFor(() => expect(screen.getAllByRole('link')).toHaveLength(2))
    expect(screen.getAllByRole('link')[0]?.getAttribute('target')).toBe('_blank')
    expect(screen.getAllByRole('link')[0]?.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('requests bookmark access from the setup click before awaiting the request', async () => {
    const port = createFakeBookmarksPort({ tree: TREE })
    const setup = render(
      <WidgetBox
        definition={createBookmarksDefinition(port)}
        options={{ folder: 'bar', openInNewTab: false, showFolderName: true }}
        page={PAGE}
        slot="middle-centre"
      />,
    )
    const button = await screen.findByRole('button', {
      name: 'Bookmarks, Allow access to bookmarks',
    })
    let requested = false
    const request = port.request
    port.request = () => {
      requested = true
      return request()
    }

    await act(async () => {
      button.click()
      expect(requested).toBe(true)
    })
    setup.unmount()
  })

  it('replaces the permission Setup button with the Widget after access is granted', async () => {
    const port = createFakeBookmarksPort({ tree: TREE })
    render(
      <WidgetBox
        definition={createBookmarksDefinition(port)}
        options={{ folder: 'bar', openInNewTab: false, showFolderName: true }}
        page={PAGE}
        slot="middle-centre"
      />,
    )

    fireEvent.click(
      await screen.findByRole('button', { name: 'Bookmarks, Allow access to bookmarks' }),
    )
    await waitFor(() => expect(screen.getAllByRole('link')).toHaveLength(2), { timeout: 1000 })
  })

  it('shows a refusal after permission is denied, clears it on retry, then shows bookmarks when granted', async () => {
    const port = createFakeBookmarksPort({ tree: TREE })
    const request = port.request
    const denied = vi.fn(async () => false)
    port.request = vi.fn().mockImplementationOnce(denied).mockImplementationOnce(request)
    render(
      <WidgetBox
        definition={createBookmarksDefinition(port)}
        options={{ folder: 'bar', openInNewTab: false, showFolderName: true }}
        page={PAGE}
        slot="middle-centre"
      />,
    )

    const button = await screen.findByRole('button', {
      name: 'Bookmarks, Allow access to bookmarks',
    })
    fireEvent.click(button)
    const refusal = await screen.findByText('Access was denied. Press to try again.')
    expect(button.getAttribute('aria-describedby')).toBe(refusal.id)
    expect((button as HTMLButtonElement).disabled).toBe(false)
    expect(denied).toHaveBeenCalledOnce()

    fireEvent.click(button)
    await waitFor(() =>
      expect(screen.queryByText('Access was denied. Press to try again.')).toBeNull(),
    )
    await waitFor(() => expect(screen.getAllByRole('link')).toHaveLength(2), { timeout: 1000 })
    expect(port.request).toHaveBeenCalledTimes(2)
  })

  it('clears the refusal as soon as a retry starts, while the request is still waiting', async () => {
    const port = createFakeBookmarksPort({ tree: TREE })
    let finishRetry!: (granted: boolean) => void
    port.request = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockImplementationOnce(() => new Promise<boolean>((resolve) => (finishRetry = resolve)))
    render(
      <WidgetBox
        definition={createBookmarksDefinition(port)}
        options={{ folder: 'bar', openInNewTab: false, showFolderName: true }}
        page={PAGE}
        slot="middle-centre"
      />,
    )

    const button = await screen.findByRole('button', {
      name: 'Bookmarks, Allow access to bookmarks',
    })
    fireEvent.click(button)
    await screen.findByText('Access was denied. Press to try again.')

    fireEvent.click(button)
    expect(screen.queryByText('Access was denied. Press to try again.')).toBeNull()
    expect(finishRetry).toBeTypeOf('function')

    await act(async () => finishRetry(false))
    expect(await screen.findByText('Access was denied. Press to try again.')).toBeTruthy()
  })

  it('does not show the refusal line when the permission request rejects', async () => {
    const port = createFakeBookmarksPort({ tree: TREE })
    port.request = vi.fn(async () => {
      throw new Error('request failed')
    })
    render(
      <WidgetBox
        definition={createBookmarksDefinition(port)}
        options={{ folder: 'bar', openInNewTab: false, showFolderName: true }}
        page={PAGE}
        slot="middle-centre"
      />,
    )

    const button = await screen.findByRole('button', {
      name: 'Bookmarks, Allow access to bookmarks',
    })
    fireEvent.click(button)
    await waitFor(() => expect(port.request).toHaveBeenCalledOnce())
    expect(screen.queryByText('Access was denied. Press to try again.')).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Bookmarks, Allow access to bookmarks' }),
    ).toBeTruthy()
  })

  it('shows the folder Need when its saved id and title are not on this device', async () => {
    const port = createFakeBookmarksPort({ granted: true, tree: TREE })
    render(
      <WidgetBox
        definition={createBookmarksDefinition(port)}
        options={{
          folder: JSON.stringify({ id: 'other-device', title: 'Reading' }),
          openInNewTab: false,
          showFolderName: true,
        }}
        page={PAGE}
        slot="middle-centre"
      />,
    )

    expect(await screen.findByRole('button', { name: 'Bookmarks, Choose a folder' })).toBeTruthy()
  })

  it('shows an empty-folder message and a count for overflow', async () => {
    const empty = createFakeBookmarksPort({
      granted: true,
      tree: [
        {
          children: [{ children: [], folderType: 'bookmarks-bar', id: 'bar', title: 'Bar' }],
          id: 'root',
          title: '',
        },
      ],
    })
    const { unmount } = render(
      <WidgetBox
        definition={createBookmarksDefinition(empty)}
        options={{ folder: 'bar', openInNewTab: false, showFolderName: false }}
        page={PAGE}
        slot="middle-centre"
      />,
    )
    expect(await screen.findByText('This folder is empty')).toBeTruthy()
    unmount()

    const items = Array.from({ length: 10 }, (_, index) => ({
      id: String(index),
      title: `Bookmark ${index}`,
      url: `https://example.com/${index}`,
    }))
    const overflow = createFakeBookmarksPort({
      granted: true,
      tree: [
        {
          children: [{ children: items, folderType: 'bookmarks-bar', id: 'bar', title: 'Bar' }],
          id: 'root',
          title: '',
        },
      ],
    })
    render(
      <WidgetBox
        definition={createBookmarksDefinition(overflow)}
        options={{ folder: 'bar', openInNewTab: false, showFolderName: false }}
        page={PAGE}
        slot="middle-centre"
      />,
    )
    await waitFor(() =>
      expect(document.querySelector('.bookmarks__more')?.textContent).toBe('+3 more'),
    )
    expect(screen.getAllByRole('link')).toHaveLength(7)
  })

  it('does not navigate when a bookmark is pressed in edit mode', async () => {
    const port = createFakeBookmarksPort({ granted: true, tree: TREE })
    const definition = createBookmarksDefinition(port)
    function Editing() {
      return (
        <EditModeProvider>
          <EditMode />
        </EditModeProvider>
      )
    }
    function EditMode() {
      const { enter } = useEditMode()
      return (
        <>
          <button onClick={enter} type="button">
            Edit
          </button>
          <WidgetBox
            definition={definition}
            options={{ folder: 'bar', openInNewTab: false, showFolderName: false }}
            page={PAGE}
            slot="middle-centre"
          />
        </>
      )
    }
    const { container } = render(<Editing />)
    await screen.findAllByRole('link')
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    const link = container.querySelector('a')!
    const arrow = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'ArrowDown',
    })
    link.dispatchEvent(arrow)
    expect(arrow.defaultPrevented).toBe(false)
    const enterKey = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' })
    link.dispatchEvent(enterKey)
    expect(enterKey.defaultPrevented).toBe(true)
    const event = new MouseEvent('click', { bubbles: true, cancelable: true })
    link.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  })

  it('explains unsupported browser APIs in the Widget', async () => {
    const port = createFakeBookmarksPort({ supported: false })
    render(
      <WidgetBox
        definition={createBookmarksDefinition(port)}
        options={{ folder: 'bar', openInNewTab: false, showFolderName: true }}
        page={PAGE}
        slot="middle-centre"
      />,
    )
    expect(
      await screen.findByText("Bookmarks aren't available in this browser", {}, { timeout: 1000 }),
    ).toBeTruthy()
  })

  it('names two Bookmarks Widgets by their saved folder titles', () => {
    const port = createFakeBookmarksPort({ granted: true, tree: TREE })
    render(
      <>
        <WidgetBox
          definition={createBookmarksDefinition(port)}
          id="reading"
          options={{
            folder: JSON.stringify({ id: 'reading', title: 'Reading' }),
            openInNewTab: false,
            showFolderName: true,
          }}
          page={PAGE}
          slot="middle-centre"
        />
        <WidgetBox
          definition={createBookmarksDefinition(port)}
          id="work"
          options={{
            folder: JSON.stringify({ id: 'work', title: 'Work' }),
            openInNewTab: false,
            showFolderName: true,
          }}
          page={PAGE}
          slot="middle-centre"
        />
      </>,
    )
    expect(screen.getByRole('group', { name: 'Bookmarks, Reading' })).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Bookmarks, Work' })).toBeTruthy()
  })
})
