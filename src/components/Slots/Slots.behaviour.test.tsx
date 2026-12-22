import { fireEvent, render, screen } from '@testing-library/preact'
import { describe, expect, it, vi } from 'vitest'

import { EditModeProvider, useEditMode } from '@/components/EditMode/useEditMode'
import { checkLayout } from '@/layout/slots'
import type { Layout, Slot } from '@/layout/slots'
import { css, rule } from '@/test/styles'
import { RemovalProvider } from '@/widgetSystem/useRemoval'

import { Slots } from './Slots'

const PAGE = { hour12: false }

const PLACE = { latitude: 48.43, longitude: -123.37, name: 'Victoria' }

/** A Widget as `sync:layout` stores it. */
const stored = (id: string, type: string, slot: Slot, options: Record<string, unknown> = {}) => ({
  id,
  options,
  slot,
  type,
})

const layoutOf = (...widgets: unknown[]): Layout => checkLayout({ v: 2, widgets })

const drawnSlots = (layout: Layout) => {
  const { container } = render(<Slots layout={layout} page={PAGE} />)
  const slots = container.querySelector('.slots')
  if (!slots) throw new Error('no Slots was drawn')
  return slots
}

describe('Slots, the names of the boxes', () => {
  const weatherAt = (id: string, slot: Slot, options: Record<string, unknown>) =>
    stored(id, 'weather', slot, options)

  it('names each box for its Widget and what tells it from another of its kind', () => {
    const slots = drawnSlots(
      layoutOf(
        stored('clock0001', 'clock', 'middle-centre'),
        weatherAt('wthr0001', 'top-left', { followDevice: false, place: PLACE }),
        weatherAt('wthr0002', 'top-centre', {
          followDevice: false,
          place: { latitude: 49.28, longitude: -123.12, name: 'Vancouver' },
        }),
        weatherAt('wthr0003', 'top-right', { followDevice: true }),
        weatherAt('wthr0004', 'middle-left', { followDevice: false, place: null }),
      ),
    )
    expect(
      [...slots.querySelectorAll('.widget-box')].map((box) => [
        box.getAttribute('role'),
        box.getAttribute('aria-label'),
      ]),
    ).toEqual([
      ['group', 'Weather, Victoria'],
      ['group', 'Weather, Vancouver'],
      ['group', 'Weather, Current location'],
      ['group', 'Weather'],
      ['group', 'Clock'],
    ])
  })

  it('calls a Widget this version does not know by the name edit mode gives it, and its type', () => {
    const slots = drawnSlots(layoutOf(stored('what0001', 'tomorrow', 'top-left')))
    const box = slots.querySelector('.widget-box')
    expect(box?.getAttribute('aria-label')).toBe('Unknown widget, tomorrow')
    expect(box?.getAttribute('role')).toBe('group')
  })

  it('tells Widgets of different unknown types apart by their types', () => {
    const slots = drawnSlots(
      layoutOf(
        stored('what0001', 'tomorrow', 'top-left'),
        stored('what0002', 'calendar', 'top-centre'),
      ),
    )

    expect(
      [...slots.querySelectorAll('.widget-box')].map((box) => box.getAttribute('aria-label')),
    ).toEqual(['Unknown widget, tomorrow', 'Unknown widget, calendar'])
  })

  it('tells two Widgets of one unknown type apart by their order in the Layout, and no other', () => {
    const slots = drawnSlots(
      layoutOf(
        stored('what0001', 'tomorrow', 'top-left'),
        stored('clock001', 'clock', 'middle-centre'),
        stored('what0002', 'tomorrow', 'top-centre'),
        stored('what0003', 'calendar', 'top-right'),
      ),
    )

    const names = new Map(
      [...slots.querySelectorAll<HTMLElement>('.widget-box')].map((box) => [
        box.dataset.widgetId,
        box.getAttribute('aria-label'),
      ]),
    )
    expect([...names]).toEqual(
      expect.arrayContaining([
        ['what0001', 'Unknown widget, tomorrow 1'],
        ['what0002', 'Unknown widget, tomorrow 2'],
        ['what0003', 'Unknown widget, calendar'],
        ['clock001', 'Clock'],
      ]),
    )
  })

  it('draws the shared error state in a Widget it does not know: its panel, with the name and what to do', () => {
    const slots = drawnSlots(layoutOf(stored('what0001', 'tomorrow', 'top-left')))
    const box = slots.querySelector('.widget-box')

    const panel = box?.querySelector('.widget-state')
    expect(panel?.getAttribute('data-state')).toBe('failed')
    expect(panel?.querySelector('.widget-state__name')?.textContent).toBe('Unknown widget')
    expect(panel?.querySelector('.widget-state__message')?.textContent).toBe(
      'Needs a newer version of Lander',
    )
    expect(box?.querySelector('.widget-box__unknown')).toBeNull()
  })
})

describe('Slots', () => {
  it('keeps a box where it is when the Layout is stored in another order', () => {
    const clock = stored('aaaaaaaa', 'clock', 'middle-centre')
    const weather = stored('bbbbbbbb', 'weather', 'top-right')
    const view = render(<Slots layout={layoutOf(clock, weather)} page={PAGE} />)
    const before = view.container.querySelector('[data-widget="clock"]')

    view.rerender(<Slots layout={layoutOf(weather, clock)} page={PAGE} />)

    expect(view.container.querySelector('[data-widget="clock"]')).toBe(before)
  })

  it("draws a Widget from its stored options, and the page's values", () => {
    const slots = drawnSlots(
      layoutOf(stored('aaaaaaaa', 'clock', 'middle-centre', { showDate: true, showSeconds: true })),
    )
    expect(slots.querySelector('.clock__date')).not.toBeNull()
    expect(slots.querySelector('.clock__time')?.textContent).toMatch(/^\d{1,2}:\d{2}:\d{2}$/)
  })

  it('draws no Weather reading by itself: a box with no place holds only its setup button', () => {
    const slots = drawnSlots(layoutOf(stored('aaaaaaaa', 'weather', 'top-right')))
    expect(slots.querySelector('.widget-box')?.getAttribute('data-slot')).toBe('top-right')
    expect(slots.querySelector('.widget-box')?.children).toHaveLength(1)
    expect(slots.querySelector('.widget-box > .widget-setup')?.textContent).toBe(
      'WeatherChoose a place',
    )
    expect(slots.querySelector('.weather')).toBeNull()
  })

  it("keeps a Widget's element when another is drawn before it in reading order", () => {
    const clock = stored('cccccccc', 'clock', 'middle-centre')
    const view = render(<Slots layout={layoutOf(clock)} page={PAGE} />)
    const before = view.container.querySelector('[data-widget="clock"]')

    view.rerender(
      <Slots layout={layoutOf(stored('aaaaaaaa', 'weather', 'top-right'), clock)} page={PAGE} />,
    )

    expect(view.container.querySelector('[data-widget="clock"]')).toBe(before)
  })

  it('keeps the element of a Widget it cannot draw too, when another comes before it', () => {
    const unknown = stored('cccccccc', 'future-widget', 'middle-left')
    const view = render(<Slots layout={layoutOf(unknown)} page={PAGE} />)
    const before = view.container.querySelector('[data-widget="future-widget"]')

    view.rerender(
      <Slots layout={layoutOf(stored('aaaaaaaa', 'calendar', 'top-left'), unknown)} page={PAGE} />,
    )

    expect(view.container.querySelector('[data-widget="future-widget"]')).toBe(before)
  })

  it('hands the Widgets the page values it is given, not its own', () => {
    // Local time, so the assertion does not depend on the machine's timezone.
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 8, 11, 21, 5, 9))
    try {
      const layout = layoutOf(stored('aaaaaaaa', 'clock', 'middle-centre'))
      const twelve = render(<Slots layout={layout} page={{ hour12: true }} />)
      expect(twelve.container.querySelector('.clock__time')?.textContent).toBe('9:05')
      const twentyFour = render(<Slots layout={layout} page={{ hour12: false }} />)
      expect(twentyFour.container.querySelector('.clock__time')?.textContent).toBe('21:05')
    } finally {
      vi.useRealTimers()
    }
  })
})

/** The Slots in edit mode, entered and left with these two buttons. */
function EditToggles() {
  const { enter, leave } = useEditMode()
  return (
    <>
      <button onClick={enter} type="button">
        enter
      </button>
      <button onClick={leave} type="button">
        leave
      </button>
    </>
  )
}

const renderEditable = (layout: Layout) => {
  const view = render(
    <EditModeProvider>
      <EditToggles />
      <Slots layout={layout} page={PAGE} />
    </EditModeProvider>,
  )
  const slots = view.container.querySelector('.slots')
  if (!slots) throw new Error('no Slots was drawn')
  return { ...view, slots }
}

const edit = () => fireEvent.click(screen.getByText('enter'))

describe('Slots in edit mode', () => {
  const THREE_OUT_OF_ORDER = layoutOf(
    stored('zzzzzzzz', 'clock', 'bottom-left'),
    stored('aaaaaaaa', 'clock', 'top-centre'),
    stored('yyyyyyyy', 'weather', 'top-right'),
  )

  it('is drawn as it was before outside edit mode: no frames, dots, tab stops or words', () => {
    const { slots } = renderEditable(THREE_OUT_OF_ORDER)

    expect(slots.classList.contains('slots--editing')).toBe(false)
    expect(slots.querySelector('.slots__dots')).toBeNull()
    expect(slots.querySelectorAll('[tabindex]')).toHaveLength(0)
    expect(slots.querySelectorAll('.widget-box__name')).toHaveLength(0)
    // Changed by W20: each box is a named group outside edit mode too (it has a tab stop and a
    // drawn name only in edit mode).
    expect(screen.getAllByRole('group').map((group) => group.getAttribute('aria-label'))).toEqual([
      'Clock',
      'Weather',
      'Clock',
    ])
  })

  it('gives each Widget a frame with its name, as a tab stop in a group of that name', () => {
    const { slots } = renderEditable(THREE_OUT_OF_ORDER)
    edit()

    const groups = screen.getAllByRole('group')
    expect(groups.map((group) => group.getAttribute('aria-label'))).toEqual([
      'Clock',
      'Weather',
      'Clock',
    ])
    for (const group of groups) {
      expect(group.getAttribute('tabindex')).toBe('0')
      expect(group.classList.contains('widget-box')).toBe(true)
    }
    // The name is drawn as well, but not read twice.
    const names = [...slots.querySelectorAll('.widget-box__name')]
    expect(names.map((name) => name.textContent)).toEqual(['Clock', 'Weather', 'Clock'])
    expect(names.every((name) => name.getAttribute('aria-hidden') === 'true')).toBe(true)
  })

  it('says the same in the frame as the box did: two Weathers are told apart by their places', () => {
    const { slots } = renderEditable(
      layoutOf(
        stored('wthr0001', 'weather', 'top-left', { followDevice: false, place: PLACE }),
        stored('wthr0002', 'weather', 'top-centre', { followDevice: true }),
      ),
    )
    const before = screen.getAllByRole('group').map((group) => group.getAttribute('aria-label'))
    edit()

    const groups = screen.getAllByRole('group')
    expect(groups.map((group) => group.getAttribute('aria-label'))).toEqual(before)
    expect(before).toEqual(['Weather, Victoria', 'Weather, Current location'])
    expect(
      [...slots.querySelectorAll('.widget-box__name')].map((name) => name.textContent),
    ).toEqual(before)
  })

  it('frames a Widget it does not know too, so it can be reached', () => {
    renderEditable(layoutOf(stored('aaaaaaaa', 'future-widget', 'middle-left')))
    edit()

    const group = screen.getByRole('group', { name: 'Unknown widget, future-widget' })
    expect(group.getAttribute('tabindex')).toBe('0')
    expect(screen.getByText('Needs a newer version of Lander')).toBeTruthy()
  })

  it('lets a person remove an unknown Widget, but has no options for it', () => {
    const remove = vi.fn()
    const layout = layoutOf(stored('future01', 'future-widget', 'middle-left'))
    render(
      <EditModeProvider>
        <EditToggles />
        <RemovalProvider value={{ available: true, remove }}>
          <Slots layout={layout} page={PAGE} />
        </RemovalProvider>
      </EditModeProvider>,
    )
    edit()

    expect(screen.getByText('Needs a newer version of Lander')).toBeTruthy()
    expect(
      screen.getByRole('button', { name: 'Remove Unknown widget, future-widget' }),
    ).toBeTruthy()
    expect(
      screen.queryByRole('button', { name: 'Unknown widget, future-widget options' }),
    ).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Remove Unknown widget, future-widget' }))

    expect(remove).toHaveBeenCalledWith('future01')
  })

  it('says how to move between Widgets, politely, when edit mode starts', () => {
    renderEditable(THREE_OUT_OF_ORDER)
    const status = document.querySelector('[aria-live="polite"]')
    if (!status) throw new Error('no live region')
    // The region is on the page before there is anything to say, so the words are announced.
    expect(status.textContent).toBe('')
    expect(status.classList.contains('visually-hidden')).toBe(true)

    edit()
    expect(status.textContent).toBe(
      'Editing widgets. Tab moves between widgets. Enter picks one up; arrow keys move it, Enter puts it down, Escape puts it back. O opens options. Delete removes a widget.',
    )

    fireEvent.click(screen.getByText('leave'))
    expect(status.textContent).toBe('')
  })

  it('does not draw the name of a Widget it does not know a second time in edit mode: its panel has it', () => {
    const { slots } = renderEditable(
      layoutOf(
        stored('what0001', 'tomorrow', 'top-left'),
        stored('clock001', 'clock', 'middle-centre'),
      ),
    )
    edit()

    const labelled = [...slots.querySelectorAll<HTMLElement>('.widget-box')]
      .filter((box) => box.querySelector('.widget-box__name'))
      .map((box) => box.dataset.widget)
    expect(labelled).toEqual(['clock'])
  })

  it('adds the reason to the words said when edit mode starts, while the Layout cannot be changed', () => {
    render(
      <EditModeProvider canChange={false}>
        <EditToggles />
        <Slots layout={layoutOf(stored('clock001', 'clock', 'middle-centre'))} page={PAGE} />
      </EditModeProvider>,
    )
    const status = document.querySelector('[aria-live="polite"]')
    if (!status) throw new Error('no live region')
    expect(status.textContent).toBe('')

    edit()

    expect(status.textContent).toBe(
      'Editing widgets. Tab moves between widgets. O opens options. Update Lander to change this.',
    )
  })

  it('keeps a Widget element when edit mode starts, so its state is not lost', () => {
    const { slots } = renderEditable(THREE_OUT_OF_ORDER)
    const before = slots.querySelector('[data-widget="weather"]')

    edit()

    expect(slots.querySelector('[data-widget="weather"]')).toBe(before)
  })
})

/**
 * A browser lays this out and happy-dom cannot, so these read two rules out of the stylesheet,
 * as a guard on what was measured to matter. The measurements are in the pull request.
 */
describe('the Slots styles', () => {
  it('cuts the words of a Widget it does not know to four lines, and drops its name in a narrow box', () => {
    expect(rule('.widget-state--unknown .widget-state__message')).toMatch(/-webkit-line-clamp:\s*4/)
    const narrow = css.slice(css.indexOf('@container (max-width: 8rem) {'))
    const body = narrow.slice(0, narrow.indexOf('\n}\n'))
    expect(body).toMatch(/\.widget-state--unknown \.widget-state__name\s*{\s*display:\s*none/)
    // Beats `.widget-state` (below it in the file, one class) for the smaller type and padding.
    expect(body).toMatch(/\.widget-state\.widget-state--unknown\s*{[^}]*font-size/)
  })

  it('keeps a long credit clear of the buttons on a narrow window', () => {
    expect(css).toMatch(
      /@media \(max-width: 48rem\) {\s*\.credit {\s*max-width: max\(8rem, calc\(100% - 17rem\)\);/,
    )
  })
})
