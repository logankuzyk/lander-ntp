import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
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
  {
    canChange = true,
    full = [] as readonly string[],
    loaded = true,
    pageValuesDisabled = false,
    saves = true,
  } = {},
) => {
  const commit = vi.fn<(next: Layout) => void>()
  const onPageValueChange = vi.fn()
  const onRemove = vi.fn()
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
          onRemove={onRemove}
          page={{ hour12: false }}
          pageValuesDisabled={pageValuesDisabled}
          roomToMove={() => (slot) => !full.includes(slot)}
        />
      </EditModeProvider>
    )
  }
  render(<Page />)
  return { commit, onPageValueChange, onRemove }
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

  it('lists a Widget of a newer version, which can be moved and removed and has no options', () => {
    const { onRemove } = draw(layoutOf({ id: 'a', slot: 'top-left', type: 'timetable' }))
    expect(rows()).toEqual([
      ['Top left', ['Unknown widget, timetable, Needs a newer version of Lander']],
    ])
    fireEvent.click(row(/^Unknown widget/))
    expect(screen.queryByRole('combobox', { name: 'Size' })).toBeNull()
    expect(screen.getByRole('combobox', { name: 'Position' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(onRemove).toHaveBeenCalledWith('a')
  })

  it('says when there are none', () => {
    draw(layoutOf())
    expect(screen.getByText('There are no widgets on the page.')).toBeTruthy()
  })

  it('lists nothing before the stored Layout has arrived', () => {
    draw(layoutOf(), { loaded: false })
    expect(document.body.textContent).toBe('')
  })

  describe('moving a Widget', () => {
    const position = () => screen.getByRole('combobox', { name: 'Position' })
    const button = (name: string) => screen.getByRole('button', { name })
    const said = () => document.querySelectorAll('[aria-live="polite"]').item(1).textContent
    const order = (layout: Layout) =>
      layout.widgets.map(
        (widget) => widget.kind !== 'malformed' && `${widget.placed.id}@${widget.placed.slot}`,
      )

    it('puts it at the end of the Slot chosen, with its row still open and focus on the choice', () => {
      const { commit } = draw(
        layoutOf(
          { id: 'a', slot: 'top-left', type: 'date' },
          { id: 'b', slot: 'bottom-right', type: 'clock' },
        ),
      )
      fireEvent.click(row(/^Date/))
      expect(position().textContent).toContain('Top left')
      fireEvent.click(position())
      fireEvent.click(screen.getByRole('option', { name: 'Bottom right' }))

      expect(commit.mock.calls.map(([layout]) => order(layout))).toEqual([
        ['b@bottom-right', 'a@bottom-right'],
      ])
      // The end of a bottom Slot is its top.
      expect(rows()).toEqual([['Bottom right', [expect.stringMatching(/^Date/), 'Clock']]])
      expect(row(/^Date/).getAttribute('aria-expanded')).toBe('true')
      expect(document.activeElement).toBe(position())
      expect(said()).toBe('Bottom right, first of two.')
    })

    it('keeps focus on the choice when the save is refused and the row goes back', async () => {
      const initial = layoutOf({ id: 'a', slot: 'top-left', type: 'clock' })
      let refuse = () => {}
      function Page() {
        const [layout, setLayout] = useState(initial)
        return (
          <EditModeProvider>
            <WidgetsSection
              commit={(next) => {
                setLayout(next)
                return new Promise((resolve) => {
                  refuse = () => {
                    setLayout(initial)
                    resolve('rejected')
                  }
                })
              }}
              layout={layout}
              loaded
              onPageValueChange={() => {}}
              onRemove={() => {}}
              page={{ hour12: false }}
              roomToMove={() => () => true}
            />
          </EditModeProvider>
        )
      }
      render(<Page />)
      fireEvent.click(row(/^Clock/))
      fireEvent.click(position())
      fireEvent.click(screen.getByRole('option', { name: 'Top right' }))
      expect(rows()[0]?.[0]).toBe('Top right')
      expect(document.activeElement).toBe(position())

      await act(async () => refuse())
      expect(rows()[0]?.[0]).toBe('Top left')
      expect(document.activeElement).toBe(position())
    })

    it('shows the Slots with no room, which cannot be chosen', () => {
      draw(layoutOf({ id: 'a', slot: 'top-left', type: 'clock' }), {
        full: ['top-right', 'middle-centre'],
      })
      fireEvent.click(row(/^Clock/))
      fireEvent.click(position())
      const options = screen.getAllByRole<HTMLButtonElement>('option')
      expect(options.map(({ textContent }) => textContent)).toEqual([
        'Top left',
        'Top centre',
        'Top right — no room',
        'Middle left',
        'Centre — no room',
        'Middle right',
        'Bottom left',
        'Bottom centre',
        'Bottom right',
      ])
      expect(options.flatMap((option, index) => (option.disabled ? [index] : []))).toEqual([2, 4])
    })

    it.each([
      ['top-left', ['a@top-left', 'b@top-left', 'c@top-left']],
      // Stored from the bottom edge up.
      ['bottom-left', ['c@bottom-left', 'b@bottom-left', 'a@bottom-left']],
    ])('goes up and down the stack as it is seen, in %s', (slot, stored) => {
      const { commit } = draw(
        layoutOf(
          ...stored.map((one) => ({
            id: one[0]!,
            slot,
            type: { a: 'date', b: 'clock', c: 'analog-clock' }[one[0]!]!,
          })),
        ),
      )
      const names = () => rows()[0]?.[1] as string[]
      expect(names().map((name) => name.slice(0, 4))).toEqual(['Date', 'Cloc', 'Anal'])

      fireEvent.click(row(/^Date/))
      expect(button('Move up').getAttribute('aria-disabled')).toBe('true')
      fireEvent.click(button('Move up'))
      expect(commit).not.toHaveBeenCalled()

      button('Move down').focus()
      fireEvent.click(button('Move down'))
      expect(names().map((name) => name.slice(0, 4))).toEqual(['Cloc', 'Date', 'Anal'])
      expect(document.activeElement).toBe(button('Move down'))
      fireEvent.click(button('Move down'))
      expect(names().map((name) => name.slice(0, 4))).toEqual(['Cloc', 'Anal', 'Date'])
      // At the end it keeps focus, and does nothing more.
      expect(document.activeElement).toBe(button('Move down'))
      expect(button('Move down').getAttribute('aria-disabled')).toBe('true')
      fireEvent.click(button('Move down'))
      expect(commit).toHaveBeenCalledTimes(2)

      fireEvent.click(button('Move up'))
      expect(names().map((name) => name.slice(0, 4))).toEqual(['Cloc', 'Date', 'Anal'])
    })
  })

  describe('adding a Widget', () => {
    const open = () => fireEvent.click(screen.getByRole('button', { name: 'Add a widget' }))

    it('puts it in its home Slot and opens its row, with focus on it', async () => {
      const { commit } = draw(layoutOf({ id: 'a', slot: 'top-left', type: 'clock' }))
      open()
      expect(screen.getByRole('menu', { name: 'Add a widget' })).toBeTruthy()
      expect(document.querySelector('.add-menu__header')).toBeNull()
      fireEvent.click(screen.getByRole('menuitem', { name: /^Date/ }))

      expect(commit).toHaveBeenCalledOnce()
      expect(rows()).toEqual([
        ['Top left', ['Clock']],
        ['Centre', [expect.stringMatching(/^Date/)]],
      ])
      expect(screen.queryByRole('menu')).toBeNull()
      await waitFor(() => expect(document.activeElement).toBe(row(/^Date/)))
      expect(row(/^Date/).getAttribute('aria-expanded')).toBe('true')
    })

    it('says why nothing can be added at the Widget limit, as the Add menu does', () => {
      draw(
        layoutOf(
          ...Array.from({ length: 8 }, (_, id) => ({
            id: String(id),
            slot: 'top-left',
            type: 'clock',
          })),
        ),
      )
      open()
      expect(screen.getByText("That's all 8 widgets. Remove one to add another.")).toBeTruthy()
      expect(
        screen.getAllByRole('menuitem').every((item) => item.getAttribute('aria-disabled')),
      ).toBe(true)
    })

    it('closes with Escape, which goes no further', () => {
      draw(layoutOf())
      const onKeyDown = vi.fn()
      document.addEventListener('keydown', onKeyDown)
      open()
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
      document.removeEventListener('keydown', onKeyDown)
      expect(screen.queryByRole('menu')).toBeNull()
      expect(onKeyDown).not.toHaveBeenCalled()
    })
  })

  it('changes nothing about where Widgets are on a Layout that cannot be changed', () => {
    draw(layoutOf({ id: 'a', slot: 'top-left', type: 'clock' }), { canChange: false })
    fireEvent.click(row(/^Clock/))
    for (const name of ['Move up', 'Move down', 'Remove', 'Add a widget']) {
      expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(true)
    }
    expect(screen.getByRole<HTMLButtonElement>('combobox', { name: 'Position' }).disabled).toBe(
      true,
    )
  })
})
