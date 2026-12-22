import { fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { accessibleName } from '@/widgetSystem/name'
import { readOptions } from '@/widgetSystem/options'
import { OptionsForm } from '@/widgetSystem/OptionsForm'
import { WidgetBox } from '@/widgetSystem/WidgetBox'

import { quickDialDefinition } from './definition'

const PAGE = { hour12: false }
const UPLOADED = 'data:image/webp;base64,YQ=='

beforeEach(async () => {
  await fakeBrowser.storage.sync.clear()
  vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false)
})

afterEach(() => void vi.restoreAllMocks())

describe('the Quick dial definition', () => {
  it('has choices about its icon only while the icon is on', () => {
    const shown = (showIcon: boolean) =>
      quickDialDefinition.options
        .filter(({ when }) => !when || when({ showIcon }))
        .map(({ id }) => id)
    expect(shown(true)).toEqual(['url', 'label', 'showIcon', 'icon', 'colour', 'newTab'])
    expect(shown(false)).toEqual(['url', 'label', 'showIcon', 'newTab'])
  })

  it('asks the site for no icon while the uploaded one is read, nor once it has been', async () => {
    await fakeBrowser.storage.sync.set({ 'icon:abcdefgh': { data: UPLOADED, v: 1 } })
    const { container } = render(
      <WidgetBox
        definition={quickDialDefinition}
        id="quickd01"
        options={{ icon: 'abcdefgh', label: 'Example', url: 'https://example.com' }}
        page={PAGE}
        slot="bottom-centre"
      />,
    )
    const link = await screen.findByRole('link', { name: 'Example' })
    expect(link.querySelector('img')).toBeNull()
    expect(link.querySelector('.quick-dial__icon')?.textContent).toBe('')
    await waitFor(() => expect(container.querySelector('img')?.getAttribute('src')).toBe(UPLOADED))
  })

  it('goes on to the site’s icon when the uploaded one is not there (it has not synced yet)', async () => {
    const { container } = render(
      <WidgetBox
        definition={quickDialDefinition}
        id="quickd01"
        options={{ icon: 'missing1', label: 'Example', url: 'https://example.com' }}
        page={PAGE}
        slot="bottom-centre"
      />,
    )
    await waitFor(() =>
      expect(container.querySelector('img')?.getAttribute('src')).toBe(
        'https://example.com/favicon.ico',
      ),
    )
  })

  it('uses the label or host as its summary and treats an unsafe stored URL as unset', () => {
    expect(
      quickDialDefinition.summary?.({
        colour: '#ffffff',
        icon: null,
        label: '',
        newTab: false,
        showIcon: true,
        url: 'github.com',
      }),
    ).toBe('github.com')
    expect(
      quickDialDefinition.summary?.({
        colour: '#ffffff',
        icon: null,
        label: 'My link',
        newTab: false,
        showIcon: true,
        url: 'github.com',
      }),
    ).toBe('My link')
    expect(
      quickDialDefinition.needs?.[0]?.met({
        colour: '#ffffff',
        icon: null,
        label: '',
        newTab: false,
        showIcon: true,
        url: 'javascript:alert(1)',
      }),
    ).toBe(false)
  })

  it('reads the nullable icon and string Site and Label options without falling back', () => {
    const options = {
      icon: null,
      label: 'Reading list',
      newTab: false,
      url: 'https://example.com/reading',
    }

    expect(readOptions(quickDialDefinition, options)).toEqual({
      ...options,
      colour: '#ffffff',
      showIcon: true,
    })
  })

  it('saves a Quick dial colour from the shared colour picker', () => {
    const onChange = vi.fn()
    render(
      <OptionsForm
        definition={quickDialDefinition}
        onChange={onChange}
        onPageValueChange={() => {}}
        options={{ icon: null, label: 'Example', newTab: false, url: 'example.com' }}
        page={PAGE}
      />,
    )

    fireEvent.click(screen.getByRole('radio', { name: 'Colour 5' }))

    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ colour: '#1d3557' }))
  })

  it('gives two Quick dials different accessible names from their labels', () => {
    expect(
      accessibleName(quickDialDefinition, {
        colour: '#ffffff',
        icon: null,
        label: 'Work',
        newTab: false,
        showIcon: true,
        url: 'https://example.com',
      }),
    ).toBe('Quick dial, Work')
    expect(
      accessibleName(quickDialDefinition, {
        colour: '#ffffff',
        icon: null,
        label: 'Reading',
        newTab: false,
        showIcon: true,
        url: 'https://example.com',
      }),
    ).toBe('Quick dial, Reading')
  })

  it('draws the Choose a site Setup button for an unsafe stored URL', async () => {
    render(
      <WidgetBox
        definition={quickDialDefinition}
        id="quickd01"
        options={{
          colour: '#ffffff',
          icon: null,
          label: '',
          newTab: false,
          showIcon: true,
          url: 'javascript:alert(1)',
        }}
        page={PAGE}
        slot="bottom-centre"
      />,
    )
    expect(await screen.findByRole('button', { name: 'Quick dial, Choose a site' })).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('link')).toBeNull())
  })
})
