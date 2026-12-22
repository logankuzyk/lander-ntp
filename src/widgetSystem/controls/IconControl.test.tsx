import { fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { iconItem } from '@/quickDial/iconStorage'

vi.mock('@/quickDial/icon', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/quickDial/icon')>()
  return { ...actual, encodeIcon: vi.fn(async () => 'data:image/webp;base64,YQ==') }
})

import { IconControl } from './IconControl'

beforeEach(async () => fakeBrowser.storage.sync.clear())

describe('Quick dial icon control', () => {
  it.each(['rejected', 'refused'])(
    'keeps the old synced icon and removes the new one when the Layout save is %s',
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
      fireEvent.click(await screen.findByRole('button', { name: 'Use this icon' }))
      await screen.findByRole('alert')

      const stored = await fakeBrowser.storage.sync.get(null)
      expect(onChange).toHaveBeenCalledWith(expect.stringMatching(/^[a-z\d]{8}$/))
      expect(stored).toEqual({ 'icon:oldicon1': { data: 'data:image/webp;base64,Yg==', v: 1 } })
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
      fireEvent.click(await screen.findByRole('button', { name: 'Use this icon' }))
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Use this icon' })).toBeNull(),
      )
      expect(await hasIcon(id), id).toBe(isKept)
      unmount()
    }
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
