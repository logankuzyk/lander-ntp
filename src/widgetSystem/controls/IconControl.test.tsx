import { act, fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { useState } from 'preact/hooks'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { iconItem } from '@/quickDial/iconStorage'

vi.mock('@/quickDial/icon', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/quickDial/icon')>()
  return { ...actual, encodeIcon: vi.fn(async () => 'data:image/webp;base64,YQ==') }
})

import { IconControl } from './IconControl'

beforeEach(async () => {
  await fakeBrowser.storage.sync.clear()
  vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false)
})

describe('Quick dial icon control', () => {
  it.each(['rejected', 'refused'])(
    'keeps the old synced icon when the Layout save is %s, and the new one for a later save',
    async (saveResult) => {
      await iconItem('oldicon1').setValue({ data: 'data:image/webp;base64,Yg==', v: 1 })
      const onChange = vi.fn(async () => saveResult)
      render(
        <IconControl
          disabled={false}
          letter="E"
          onChange={onChange}
          siteIcon="/site.ico"
          value="oldicon1"
        />,
      )

      fireEvent.change(screen.getByLabelText('Choose an icon image'), {
        target: { files: [new File(['source'], 'icon.png', { type: 'image/png' })] },
      })
      await screen.findByRole('alert')

      const stored = await fakeBrowser.storage.sync.get(null)
      expect(onChange).toHaveBeenCalledWith(expect.stringMatching(/^[a-z\d]{8}$/))
      const [[id]] = onChange.mock.calls as unknown as [[string]]
      expect(stored).toEqual({
        [`icon:${id}`]: { data: 'data:image/webp;base64,YQ==', v: 1 },
        'icon:oldicon1': { data: 'data:image/webp;base64,Yg==', v: 1 },
      })
    },
  )

  it('deletes the icon that was replaced, once the stored Layout does not name it', async () => {
    const old = { data: 'data:image/webp;base64,Yg==', v: 1 as const }
    await iconItem('oldicon1').setValue(old)
    await iconItem('oldicon2').setValue(old)
    // The change of the second has yet to reach the storage.
    await fakeBrowser.storage.sync.set({
      layout: { v: 2, widgets: [{ options: { icon: 'oldicon2' } }] },
    })
    const hasIcon = async (id: string) =>
      Object.hasOwn(await fakeBrowser.storage.sync.get(null), `icon:${id}`)
    for (const [id, isKept] of [
      ['oldicon1', false],
      ['oldicon2', true],
    ] as const) {
      const { unmount } = render(
        <IconControl
          disabled={false}
          letter="E"
          onChange={async () => true}
          siteIcon=""
          value={id}
        />,
      )
      fireEvent.change(screen.getByLabelText('Choose an icon image'), {
        target: { files: [new File(['source'], 'icon.png', { type: 'image/png' })] },
      })
      const changeIcon = screen.getByRole('button', { name: 'Change icon' })
      expect(changeIcon.getAttribute('aria-disabled')).toBe('true')
      await waitFor(() => expect(changeIcon.getAttribute('aria-disabled')).toBeNull())
      expect(await hasIcon(id), id).toBe(isKept)
      act(() => unmount())
    }
  })

  it('goes on to the site’s icon and then its letter when a picture cannot be drawn', async () => {
    await iconItem('oldicon1').setValue({ data: 'data:image/webp;base64,Yg==', v: 1 })
    const { container } = render(
      <IconControl
        disabled={false}
        letter="E"
        onChange={() => {}}
        siteIcon="/site.ico"
        value="oldicon1"
      />,
    )
    const image = () => container.querySelector('img')
    await waitFor(() => expect(image()?.getAttribute('src')).toBe('data:image/webp;base64,Yg=='))
    fireEvent.error(image()!)
    expect(image()?.getAttribute('src')).toBe('/site.ico')
    fireEvent.error(image()!)
    expect(image()).toBeNull()
    expect(container.querySelector('.icon-editor__preview')?.textContent).toBe('E')
  })

  it('does not ask the site for its icon while the uploaded one is read', async () => {
    await iconItem('oldicon1').setValue({ data: 'data:image/webp;base64,Yg==', v: 1 })
    const { container } = render(
      <IconControl
        disabled={false}
        letter="E"
        onChange={() => {}}
        siteIcon="/site.ico"
        value="oldicon1"
      />,
    )
    expect(container.querySelector('img')).toBeNull()
    await waitFor(() =>
      expect(container.querySelector('img')?.getAttribute('src')).toBe(
        'data:image/webp;base64,Yg==',
      ),
    )
  })

  it('keeps the uploaded icon when using the site icon fails to save the Layout', async () => {
    await iconItem('oldicon1').setValue({ data: 'data:image/webp;base64,Yg==', v: 1 })
    const onChange = vi.fn(async () => 'refused')
    render(
      <IconControl
        disabled={false}
        letter="E"
        onChange={onChange}
        siteIcon="/site.ico"
        value="oldicon1"
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Remove uploaded icon' }))

    await screen.findByRole('alert')
    expect(onChange).toHaveBeenCalledWith(null)
    expect(await fakeBrowser.storage.sync.get('icon:oldicon1')).toEqual({
      'icon:oldicon1': { data: 'data:image/webp;base64,Yg==', v: 1 },
    })
  })

  it('takes no other change while one is saved, and keeps the focus on the pressed button', async () => {
    await iconItem('oldicon1').setValue({ data: 'data:image/webp;base64,Yg==', v: 1 })
    let finish = (_: string) => {}
    const onChange = vi.fn(() => new Promise<string>((resolve) => (finish = resolve)))
    render(
      <IconControl
        disabled={false}
        letter="E"
        onChange={onChange}
        siteIcon="/site.ico"
        value="oldicon1"
      />,
    )
    const button = (name: string) => screen.getByRole('button', { name })
    fireEvent.change(screen.getByLabelText('Choose an icon image'), {
      target: { files: [new File(['source'], 'icon.png', { type: 'image/png' })] },
    })
    const change = button('Change icon')
    change.focus()
    fireEvent.click(button('Remove uploaded icon'))
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    fireEvent.click(button('Remove uploaded icon'))
    for (const name of ['Change icon', 'Remove uploaded icon'])
      expect(button(name).getAttribute('aria-disabled'), name).toBe('true')
    expect(document.activeElement).toBe(change)

    finish('refused')
    await screen.findByRole('alert')
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith(expect.stringMatching(/^[a-z\d]{8}$/))

    fireEvent.click(button('Remove uploaded icon'))
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(null))
  })

  /** The control with the icon it is given, as the page has it. */
  function Editor() {
    const [value, setValue] = useState<string | null>('oldicon1')
    const onChange = async (id: string | null) => {
      setValue(id)
      return true
    }
    return <IconControl disabled={false} letter="E" onChange={onChange} siteIcon="" value={value} />
  }

  it('uses a picture as soon as it is chosen, with nothing more to press', async () => {
    await iconItem('oldicon1').setValue({ data: 'data:image/webp;base64,Yg==', v: 1 })
    const { container } = render(<Editor />)
    fireEvent.change(screen.getByLabelText('Choose an icon image'), {
      target: { files: [new File(['source'], 'icon.png', { type: 'image/png' })] },
    })
    await waitFor(() =>
      expect(container.querySelector('img')?.getAttribute('src')).toBe(
        'data:image/webp;base64,YQ==',
      ),
    )
    expect(screen.queryByRole('button', { name: /use/i })).toBeNull()
  })

  it('moves the focus to “Change icon” when “Remove uploaded icon” goes away with the change', async () => {
    await iconItem('oldicon1').setValue({ data: 'data:image/webp;base64,Yg==', v: 1 })
    render(<Editor />)
    const button = screen.getByRole('button', { name: 'Remove uploaded icon' })
    button.focus()
    fireEvent.click(button)
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Remove uploaded icon' })).toBeNull(),
    )
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Change icon' }))
  })

  it('shows an accessible pencil control over the favicon preview', () => {
    render(
      <IconControl
        disabled={false}
        letter="E"
        onChange={() => {}}
        siteIcon="/site.ico"
        value={null}
      />,
    )

    expect(screen.getByRole('button', { name: 'Change icon' })).toBeTruthy()
    expect(screen.getByLabelText('Choose an icon image')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Upload' })).toBeNull()
  })
})
