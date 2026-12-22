import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { useState } from 'preact/hooks'
import { describe, expect, it, vi } from 'vitest'

import { EditModeProvider } from '@/components/EditMode/useEditMode'
import { checkLayout, type Layout } from '@/layout/slots'
import { makePlace } from '@/test/fixtures'

import { WidgetsSection } from './WidgetsSection'

type Stored = {
  id: string
  options?: Record<string, unknown>
  size?: string
  slot: string
  type: string
}

const layoutOf = (...widgets: Stored[]) =>
  checkLayout({ v: 2, widgets: widgets.map((widget) => ({ options: {}, ...widget })) })

const draw = (
  initial: Layout,
  { canChange = true, loaded = true, pageValuesDisabled = false, saves = true } = {},
) => {
  const commit = vi.fn<(next: Layout) => void>()
  const onPageValueChange = vi.fn()
  function Page() {
    const [layout, setLayout] = useState(initial)
    return (
      <EditModeProvider canChange={canChange}>
        <WidgetsSection
          commit={(next) => {
            commit(next)
            if (saves) setLayout(next)
          }}
          layout={layout}
          loaded={loaded}
          onPageValueChange={onPageValueChange}
          page={{ hour12: false }}
          pageValuesDisabled={pageValuesDisabled}
        />
      </EditModeProvider>
    )
  }
  render(<Page />)
  return { commit, onPageValueChange }
}

const rows = () =>
  screen.getAllByRole('list').map((list) => {
    const title = document.getElementById(list.getAttribute('aria-labelledby') ?? '')?.textContent
    return [
      title,
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ]
  })
const row = (name: RegExp) => screen.getByRole('button', { name })
const placed = (layout: Layout | undefined, id: string) =>
  layout?.widgets.flatMap((widget) =>
    widget.kind !== 'malformed' && widget.placed.id === id ? [widget.placed] : [],
  )[0]

describe('the Widgets section', () => {
  it('lists every Widget under its Slot, in reading order, a bottom stack from the top down', () => {
    draw(
      layoutOf(
        { id: 'low', slot: 'bottom-left', type: 'clock' },
        { id: 'high', options: { showDate: true }, slot: 'bottom-left', type: 'clock' },
        { id: 'mid', slot: 'middle-centre', type: 'date' },
        {
          id: 'sky',
          options: { place: makePlace(), unit: 'celsius' },
          slot: 'top-right',
          type: 'weather',
        },
      ),
    )
    expect(rows()).toEqual([
      ['Top right', ['Weather, Victoria, °C']],
      ['Centre', ['Date, Line']],
      ['Bottom left', ['Clock, With the date', 'Clock']],
    ])
  })

  it('numbers rows only when nothing on them differs', () => {
    draw(
      layoutOf(
        { id: 'a', slot: 'top-left', type: 'clock' },
        { id: 'b', options: { showSeconds: true }, slot: 'top-left', type: 'clock' },
        { id: 'c', slot: 'bottom-right', type: 'clock' },
      ),
    )
    expect(rows()).toEqual([
      ['Top left', ['Clock 1', 'Clock, With seconds']],
      ['Bottom right', ['Clock 2']],
    ])
  })

  it('opens one row at a time to its options and its size', () => {
    draw(
      layoutOf(
        { id: 'a', slot: 'top-left', type: 'clock' },
        { id: 'b', size: 'L', slot: 'top-right', type: 'date' },
      ),
    )
    expect(screen.queryByRole('switch')).toBeNull()

    fireEvent.click(row(/^Clock/))
    expect(row(/^Clock/).getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('switch', { name: 'Show seconds' })).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'Size' }).textContent).toContain('Medium')

    fireEvent.click(row(/^Date/))
    expect(row(/^Clock/).getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('switch', { name: 'Show seconds' })).toBeNull()
    expect(screen.getByRole('combobox', { name: 'Size' }).textContent).toContain('Large')

    fireEvent.click(row(/^Date/))
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it('saves each change at once, on top of the last, and the row says what it is now', async () => {
    // The page has not drawn the first change when the second is made.
    const { commit } = draw(layoutOf({ id: 'a', slot: 'top-left', type: 'clock' }), {
      saves: false,
    })
    fireEvent.click(row(/^Clock/))
    fireEvent.click(screen.getByRole('switch', { name: 'Show seconds' }))
    fireEvent.click(screen.getByRole('combobox', { name: 'Size' }))
    fireEvent.click(screen.getByRole('option', { name: 'Small' }))
    await waitFor(() => expect(commit).toHaveBeenCalledTimes(2))
    expect(placed(commit.mock.calls[0]![0], 'a')).toMatchObject({ options: { showSeconds: true } })
    expect(placed(commit.mock.calls[1]![0], 'a')).toMatchObject({
      options: { showSeconds: true },
      size: 'S',
    })
  })

  it('keeps the row open, and its focus, when a change renames it', () => {
    draw(layoutOf({ id: 'a', slot: 'top-left', type: 'clock' }))
    fireEvent.click(row(/^Clock/))
    const seconds = screen.getByRole('switch', { name: 'Show seconds' })
    seconds.focus()
    fireEvent.click(seconds)
    expect(row(/^Clock.*With seconds/).getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(seconds)
  })

  it('passes a page-wide value on without saving the Layout', () => {
    const { commit, onPageValueChange } = draw(
      layoutOf({ id: 'a', slot: 'top-left', type: 'clock' }),
    )
    fireEvent.click(row(/^Clock/))
    fireEvent.click(screen.getByRole('switch', { name: '24-hour time' }))
    expect(onPageValueChange).toHaveBeenCalledWith('hour12', true)
    expect(commit).not.toHaveBeenCalled()
  })

  it('shows a Layout that cannot be changed, says so, and changes nothing', () => {
    const { commit } = draw(layoutOf({ id: 'a', slot: 'top-left', type: 'clock' }), {
      canChange: false,
    })
    expect(screen.getByText('Update Lander to change this.')).toBeTruthy()
    fireEvent.click(row(/^Clock/))
    const seconds = screen.getByRole<HTMLInputElement>('switch', { name: 'Show seconds' })
    expect(seconds.disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('combobox', { name: 'Size' }).disabled).toBe(true)
    fireEvent.click(seconds)
    expect(commit).not.toHaveBeenCalled()
  })

  it('holds only the page-wide value back when it is the settings that cannot be changed', () => {
    draw(layoutOf({ id: 'a', slot: 'top-left', type: 'clock' }), { pageValuesDisabled: true })
    fireEvent.click(row(/^Clock/))
    const isOff = (name: string) => screen.getByRole<HTMLInputElement>('switch', { name }).disabled
    expect([isOff('24-hour time'), isOff('Show seconds')]).toEqual([true, false])
  })

  it('lists a Widget of a newer version, which does not open', () => {
    draw(layoutOf({ id: 'a', slot: 'top-left', type: 'calendar' }))
    expect(rows()).toEqual([
      ['Top left', ['Unknown widget, calendar, Needs a newer version of Lander']],
    ])
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('says when there are none', () => {
    draw(layoutOf())
    expect(screen.getByText('There are no widgets on the page.')).toBeTruthy()
  })

  it('lists nothing before the stored Layout has arrived', () => {
    draw(layoutOf(), { loaded: false })
    expect(document.body.textContent).toBe('')
  })
})
