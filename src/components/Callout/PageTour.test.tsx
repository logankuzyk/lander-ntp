import { act, fireEvent, render, screen, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AddMenuControlProvider } from '@/components/AddMenu/useAddMenuControl'
import { EditModeProvider, useEditMode } from '@/components/EditMode/useEditMode'
import type { Layout } from '@/layout/slots'
import type { TourStop } from '@/onboarding/callouts'
import { COPY } from '@/onboarding/copy'

import { MISSING_MS, PageTour } from './PageTour'

// A tour of a few stops on a bare page, to see what it does with a stop whose target is not
// there. The page here has an Edit button and nothing else.

const STOPS: readonly TourStop[] = [
  {
    body: 'First.',
    id: 'first',
    show: { adding: false, editing: false },
    target: 'edit',
    title: 'First',
  },
  {
    body: 'Second, pointing at a thing that is never drawn.',
    id: 'second',
    show: { adding: false, editing: false },
    target: 'menu:nothing',
    title: 'Second',
  },
  {
    body: 'Third.',
    id: 'third',
    show: { adding: false, editing: false },
    target: 'edit',
    title: 'Third',
  },
  { body: 'In the panel.', id: 'panel', section: 'photos', title: 'Panel' },
]

const EMPTY_LAYOUT: Layout = { extra: {}, readOnly: false, widgets: [] }

const onEnd = vi.fn()
const onFinish = vi.fn()
const openInfo = vi.fn()
const closeInfo = vi.fn()

function EditToggle() {
  const { editing, enter, leave } = useEditMode()
  return (
    <button
      data-callout-target="edit"
      data-edit-toggle
      onClick={() => (editing ? leave() : enter())}
      type="button"
    >
      {editing ? 'Done' : 'Edit'}
    </button>
  )
}

function renderTour(
  stops: readonly TourStop[] = STOPS,
  info: { closeInfo?: () => void; openInfo?: () => void } = {},
) {
  return render(
    <EditModeProvider>
      <AddMenuControlProvider>
        <EditToggle />
        <PageTour
          closeInfo={info.closeInfo}
          layout={EMPTY_LAYOUT}
          onEnd={onEnd}
          onFinish={onFinish}
          openInfo={info.openInfo}
          stops={stops}
        />
      </AddMenuControlProvider>
    </EditModeProvider>,
  )
}

beforeEach(() => {
  onEnd.mockReset()
  onFinish.mockReset()
  openInfo.mockReset()
  closeInfo.mockReset()
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(100, 800, 40, 40),
  )
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(256)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(140)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const title = () => screen.getByRole('note').querySelector('strong')?.textContent
const next = () =>
  fireEvent.click(within(screen.getByRole('note')).getByRole('button', { name: COPY['tour.next'] }))

describe('a stray press during the tour', () => {
  it('asks before a primary press away from the note and its target can act', async () => {
    renderTour()
    await act(async () => {})

    const press = new Event('pointerdown', { bubbles: true, cancelable: true }) as PointerEvent
    Object.defineProperty(press, 'button', { value: 0 })
    fireEvent(document.body, press)

    expect(press.defaultPrevented).toBe(true)
    expect(screen.getByRole('dialog', { name: 'Leave the tour?' })).toBeTruthy()
    expect(title()).toBe('First')
    expect(onEnd).not.toHaveBeenCalled()
  })
})

describe('the stray press warning', () => {
  it('does not let the click from a held outside press activate the warning', async () => {
    renderTour()
    await act(async () => {})
    const press = new Event('pointerdown', { bubbles: true, cancelable: true }) as PointerEvent
    Object.defineProperty(press, 'button', { value: 0 })
    fireEvent(document.body, press)
    const dialog = screen.getByRole('dialog', { name: 'Leave the tour?' })
    const stay = screen.getByRole('button', { name: COPY['tour-leave.stay'] })
    const auxClick = new MouseEvent('click', { bubbles: true, button: 2, cancelable: true })
    fireEvent(document.body, auxClick)
    expect(auxClick.defaultPrevented).toBe(false)

    fireEvent.pointerUp(document.body, { button: 0 })
    const click = new MouseEvent('click', { bubbles: true, button: 0, cancelable: true })
    fireEvent(stay, click)

    expect(click.defaultPrevented).toBe(true)
    expect(screen.getByRole('dialog', { name: 'Leave the tour?' })).toBe(dialog)
    expect(title()).toBe('First')
    expect(onEnd).not.toHaveBeenCalled()
  })

  it('keeps the tour when the browser closes the warning dialog', async () => {
    renderTour()
    await act(async () => {})
    const press = new Event('pointerdown', { bubbles: true, cancelable: true }) as PointerEvent
    Object.defineProperty(press, 'button', { value: 0 })
    fireEvent(document.body, press)
    fireEvent(screen.getByRole('dialog', { name: 'Leave the tour?' }), new Event('close'))

    expect(title()).toBe('First')
    expect(onEnd).not.toHaveBeenCalled()
  })

  it('leaves a right press and a press on the current target alone', async () => {
    renderTour()
    await act(async () => {})

    const right = new Event('pointerdown', { bubbles: true, cancelable: true }) as PointerEvent
    Object.defineProperty(right, 'button', { value: 2 })
    fireEvent(document.body, right)
    const target = screen.getByRole('button', { name: 'Edit' })
    fireEvent.pointerDown(target, { button: 0 })

    expect(right.defaultPrevented).toBe(false)
    expect(screen.queryByRole('dialog', { name: 'Leave the tour?' })).toBeNull()
    expect(title()).toBe('First')
  })

  it('treats any press inside the Add menu as belonging to the Add stop', async () => {
    const view = render(
      <EditModeProvider>
        <AddMenuControlProvider>
          <EditToggle />
          <div class="add-menu">
            <span class="add-menu__title">Add a widget</span>
            <div class="add-menu__items" role="menu">
              <button data-callout-target="menu:clock" role="menuitem" type="button">
                Clock
              </button>
              <button data-callout-target="menu:weather" role="menuitem" type="button">
                Weather
              </button>
            </div>
          </div>
          <PageTour
            layout={EMPTY_LAYOUT}
            onEnd={onEnd}
            onFinish={onFinish}
            stops={[
              {
                body: 'Pick a widget.',
                id: 'add',
                show: { adding: true, editing: true },
                target: 'menu:clock',
                title: 'Add',
              },
            ]}
          />
        </AddMenuControlProvider>
      </EditModeProvider>,
    )
    await act(async () => {})

    for (const el of [
      view.container.querySelector('.add-menu')!,
      view.getByText('Add a widget'),
      view.getByRole('menu'),
      view.getByRole('menuitem', { name: 'Weather' }),
    ]) {
      const press = new Event('pointerdown', { bubbles: true, cancelable: true }) as PointerEvent
      Object.defineProperty(press, 'button', { value: 0 })
      fireEvent(el, press)
      expect(press.defaultPrevented).toBe(false)
      expect(screen.queryByRole('dialog', { name: 'Leave the tour?' })).toBeNull()
    }
  })

  it('leaves when Leave tour is chosen and puts focus on Edit after the dialog closes', async () => {
    renderTour()
    await act(async () => {})
    const edit = screen.getByRole('button', { name: 'Edit' })
    const nativeFocus = HTMLElement.prototype.focus
    let openDialogWhenFocused: 'never-focused' | Element | null = 'never-focused'
    vi.spyOn(edit, 'focus').mockImplementation((options) => {
      openDialogWhenFocused = document.querySelector('dialog[open]')
      nativeFocus.call(edit, options)
    })

    const press = new Event('pointerdown', { bubbles: true, cancelable: true }) as PointerEvent
    Object.defineProperty(press, 'button', { value: 0 })
    fireEvent(document.body, press)
    fireEvent.pointerUp(document.body, { button: 0 })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    fireEvent.click(screen.getByRole('button', { name: COPY['tour-leave.leave'] }))
    await act(async () => {})

    expect(onEnd).toHaveBeenCalledOnce()
    expect(openDialogWhenFocused).toBeNull()
    expect(document.activeElement).toBe(edit)
  })

  it('puts focus on Keep going and Escape returns to the same stop', async () => {
    renderTour()
    await act(async () => {})
    const press = new Event('pointerdown', { bubbles: true, cancelable: true }) as PointerEvent
    Object.defineProperty(press, 'button', { value: 0 })
    fireEvent(document.body, press)

    const dialog = screen.getByRole('dialog', { name: 'Leave the tour?' })
    expect(document.activeElement).toBe(
      within(dialog).getByRole('button', { name: COPY['tour-leave.stay'] }),
    )
    fireEvent(dialog, new Event('cancel', { cancelable: true }))
    await act(async () => {})

    expect(screen.queryByRole('dialog', { name: 'Leave the tour?' })).toBeNull()
    expect(title()).toBe('First')
    expect(onEnd).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(
      within(screen.getByRole('note')).getByRole('button', { name: COPY['tour.next'] }),
    )
  })
})

describe('focus when the tour starts', () => {
  it('goes to the Next button when it was dropped to the page', async () => {
    renderTour()
    await act(async () => {})

    expect(document.activeElement).toBe(
      within(screen.getByRole('note')).getByRole('button', { name: COPY['tour.next'] }),
    )
  })

  it('stays where it is when it was on something', async () => {
    const view = render(<button type="button">a control</button>)
    const control = view.getByRole('button', { name: 'a control' })
    control.focus()

    renderTour()
    await act(async () => {})

    expect(document.activeElement).toBe(control)
  })
})

describe('photo details during a tour', () => {
  it('closes details when the run ends', async () => {
    const view = renderTour(
      [
        STOPS[0]!,
        {
          body: 'Look at the photo details.',
          id: 'details',
          show: { adding: false, editing: false, info: true },
          target: 'edit',
          title: 'Photo details',
        },
      ],
      { closeInfo, openInfo },
    )
    await act(async () => {})
    next()
    await act(async () => {})
    expect(openInfo).toHaveBeenCalledTimes(1)

    view.unmount()

    expect(closeInfo).toHaveBeenCalledTimes(1)
  })
})

describe('page state between stops', () => {
  it('leaves Edit mode when the next stop does not need it', async () => {
    renderTour([
      {
        body: 'Arrange the page.',
        id: 'edit',
        show: { adding: false, editing: true },
        target: 'edit',
        title: 'Edit',
      },
      {
        body: 'Look at the Background.',
        id: 'background',
        show: { adding: false, editing: false },
        target: 'edit',
        title: 'Background',
      },
    ])
    await act(async () => {})

    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy()
    next()
    await act(async () => {})

    expect(title()).toBe('Background')
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull()
  })
})

describe('a stop whose target is not on the page', () => {
  it('is planned with the stops that have one: it is left to the page to say it is missing', async () => {
    renderTour()
    await act(async () => {})

    // Three stops on the page, and the panel's: a tour does not know what the page will draw.
    expect(screen.getByRole('note').querySelector('.callout__progress')?.textContent).toBe('1 of 4')
  })

  it('draws no note while it waits, then goes on to the next stop instead of holding the tour', async () => {
    renderTour()
    await act(async () => {})
    next()
    await act(async () => {})
    expect(screen.queryByRole('note')).toBeNull()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(MISSING_MS + 50)
    })

    expect(title()).toBe('Third')
  })

  it('waits one and a half seconds for a target, and no more: not a second less, not ten seconds more', async () => {
    renderTour()
    await act(async () => {})
    next()
    await act(async () => {})

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_400)
    })
    // Still waiting: no note, and the tour has not moved.
    expect(screen.queryByRole('note')).toBeNull()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    expect(title()).toBe('Third')
  })

  it('keeps its stop when the target arrives in time', async () => {
    const { container } = renderTour()
    await act(async () => {})
    next()
    await act(async () => {})

    await act(async () => {
      await vi.advanceTimersByTimeAsync(MISSING_MS / 2)
    })
    const late = document.createElement('div')
    late.setAttribute('data-callout-target', 'menu:nothing')
    container.append(late)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(MISSING_MS)
    })

    expect(title()).toBe('Second')
  })

  it('goes on when the target is closed while its note is up, unless it is opened again in time', async () => {
    const { container } = renderTour()
    const target = document.createElement('div')
    target.setAttribute('data-callout-target', 'menu:nothing')
    container.append(target)
    await act(async () => {})
    next()
    await act(async () => {})
    expect(title()).toBe('Second')

    const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
    target.remove()
    await wait(MISSING_MS / 2)
    container.append(target)
    await wait(MISSING_MS * 2)
    expect(title()).toBe('Second')

    target.remove()
    await wait(MISSING_MS - 50)
    expect(screen.queryByRole('note')).toBeNull()
    await wait(100)
    expect(title()).toBe('Third')
  })

  it('goes on to the panel when no stop is left on the page', async () => {
    renderTour([STOPS[0]!, STOPS[1]!, STOPS[3]!])
    await act(async () => {})
    next()
    await act(async () => {})

    await act(async () => {
      await vi.advanceTimersByTimeAsync(MISSING_MS + 50)
    })

    expect(onFinish).toHaveBeenCalledTimes(1)
    expect(onEnd).not.toHaveBeenCalled()
  })
})
