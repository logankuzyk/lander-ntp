import { act, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { EditModeProvider, useEditMode } from '@/components/EditMode/useEditMode'
import { checkLayout, type Layout, type Slot } from '@/layout/slots'
import { RemovalProvider } from '@/widgetSystem/useRemoval'

import { Slots } from './Slots'

// The test DOM lays nothing out: every Widget is 200 by 100 unless it is in HEIGHTS, and the page
// is 1440 by 844 above the Bottom bar.
const HEIGHTS: Record<string, number> = {}
/** Has every Widget half the size outside the middle Slot, as the clocks are. */
let bySlot = false
const remove = vi.fn()

beforeEach(() => {
  remove.mockReset()
  bySlot = false
  for (const id of Object.keys(HEIGHTS)) delete HEIGHTS[id]
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return bySlot && this.dataset.slot !== 'middle-centre' ? 100 : 200
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    const height = HEIGHTS[this.dataset.widgetId ?? ''] ?? 100
    return bySlot && this.dataset.slot !== 'middle-centre' ? height / 2 : height
  })
  vi.stubGlobal('innerWidth', 1440)
  vi.stubGlobal('innerHeight', 900)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const layoutOf = (...widgets: [id: string, slot: Slot][]) =>
  checkLayout({
    v: 2,
    widgets: widgets.map(([id, slot]) => ({ id, options: {}, slot, type: 'clock' })),
  })

const order = (layout: Layout | undefined) =>
  layout?.widgets.map((widget) =>
    widget.kind === 'malformed' ? null : `${widget.placed.id}@${widget.placed.slot}`,
  )

function EditButton() {
  const { editing, enter, leave } = useEditMode()
  return (
    <button onClick={editing ? leave : enter} type="button">
      {editing ? 'Done' : 'Edit'}
    </button>
  )
}

const draw = (layout: Layout, { canChange = true } = {}) => {
  const commit = vi.fn<(next: Layout) => void>()
  const tree = (of: Layout) => (
    <EditModeProvider canChange={canChange}>
      <EditButton />
      <RemovalProvider value={{ available: true, remove }}>
        <Slots commit={commit} layout={of} page={{ hour12: false }} />
      </RemovalProvider>
    </EditModeProvider>
  )
  const view = render(tree(layout))
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
  return { commit, redraw: (next: Layout) => view.rerender(tree(next)) }
}

const frameOf = (id: string) => document.querySelector<HTMLElement>(`[data-widget-id="${id}"]`)!
const at = (id: string) =>
  (
    document
      .querySelector<HTMLElement>(`[data-slot-item="${id}"]`)!
      .style.transform.match(/-?[\d.]+/g) ?? []
  )
    .slice(0, 2)
    .map(Number)
const said = () => document.querySelector('[aria-live="polite"]')?.textContent
const areas = () => document.querySelectorAll('.slots__area').length
const press = (...keys: string[]) => {
  for (const key of keys) fireEvent.keyDown(document.activeElement ?? document.body, { key })
}
const pickUp = (id: string, key = 'Enter') => {
  act(() => frameOf(id).focus())
  press(key)
}

const KEYS = 'Arrow keys move it, Enter puts it down, Escape puts it back.'

describe('Slots, moving a Widget from the keyboard', () => {
  it.each(['Enter', ' '])('picks one up with "%s", shows the areas and says where it is', (key) => {
    draw(layoutOf(['a', 'top-left'], ['b', 'top-left']))
    pickUp('b', key)
    expect(areas()).toBe(9)
    expect(said()).toBe(`Clock picked up. Top left, second of two. ${KEYS}`)
  })

  it('walks down the column, drawing it at each place and reading it out', () => {
    draw(layoutOf(['a', 'top-left'], ['b', 'middle-left'], ['c', 'bottom-left']))
    pickUp('a')
    expect(said()).toBe(`Clock picked up. Top left. ${KEYS}`)

    const steps: [string, number][] = []
    for (let press_ = 0; press_ < 5; press_++) {
      press('ArrowDown')
      steps.push([said() ?? '', at('a')[1]!])
    }
    expect(steps).toEqual([
      // The middle stack of two is centred on 450.
      ['Middle left, first of two.', 338],
      ['Middle left, second of two.', 462],
      ['Bottom left, first of two.', 604],
      ['Bottom left, second of two.', 728],
      ['Bottom left, second of two. No room further that way.', 728],
    ])
  })

  it('goes across to the next column, and names the middle one plainly', () => {
    draw(layoutOf(['a', 'middle-left']))
    pickUp('a')
    press('ArrowRight')
    expect(said()).toBe('Centre.')
    press('ArrowRight')
    expect(said()).toBe('Middle right.')
    expect(at('a')[0]).toBe(1220)
    press('ArrowRight')
    expect(said()).toBe('Middle right. No room further that way.')
  })

  it('draws a Widget at the size it has where it has got to, and as it was when put back', () => {
    bySlot = true
    draw(layoutOf(['a', 'middle-centre']))
    pickUp('a')
    expect(at('a')).toEqual([620, 400])
    press('ArrowLeft')
    // 100 by 50 there, on the left and centred on 450.
    expect(frameOf('a').dataset.slot).toBe('middle-left')
    expect(at('a')).toEqual([20, 425])
    press('Escape')
    expect(frameOf('a').dataset.slot).toBe('middle-centre')
    expect(at('a')).toEqual([620, 400])
  })

  it('leaves a Widget as it was after a key that had nowhere to take it', () => {
    bySlot = true
    HEIGHTS.a = 400
    HEIGHTS.b = 1500
    HEIGHTS.c = 1500
    draw(layoutOf(['a', 'middle-centre'], ['b', 'top-left'], ['c', 'top-right']))
    pickUp('a')
    press('ArrowLeft')
    expect(said()).toBe('Centre. No room further that way.')
    expect(frameOf('a').dataset.slot).toBe('middle-centre')
  })

  it('passes over a column with no room, which is marked', () => {
    HEIGHTS.tall = 750
    draw(layoutOf(['a', 'top-left'], ['tall', 'top-centre']))
    pickUp('a')
    const full = [...document.querySelectorAll<HTMLElement>('.slots__area')].map(
      ({ dataset }) => dataset.full === 'true',
    )
    expect(full.flatMap((is, index) => (is ? [index] : []))).toEqual([1, 4, 7])
    press('ArrowRight')
    expect(said()).toBe('Top right.')
  })

  it.each(['Enter', ' '])('puts it down with "%s": one save, and says where', (key) => {
    const { commit } = draw(layoutOf(['a', 'top-left'], ['b', 'top-right']))
    pickUp('a')
    press('ArrowRight', 'ArrowRight')
    expect(commit).not.toHaveBeenCalled()
    press(key)
    expect(commit).toHaveBeenCalledOnce()
    expect(order(commit.mock.calls[0]?.[0])).toEqual(['a@top-right', 'b@top-right'])
    expect(said()).toBe('Clock put down. Top right, first of two.')
    expect(areas()).toBe(0)
  })

  it('keeps focus on the Widget where it has gone, so that it can be picked up again', () => {
    const { commit, redraw } = draw(layoutOf(['a', 'top-left'], ['b', 'top-right']))
    pickUp('a')
    press('ArrowRight', 'ArrowRight', 'ArrowDown', 'Enter')
    // A browser takes focus off an element that is moved in the document; the test DOM does not.
    act(() => (document.activeElement as HTMLElement).blur())
    expect(document.activeElement).toBe(document.body)

    redraw(commit.mock.calls[0]![0])
    expect(document.activeElement).toBe(frameOf('a'))
  })

  it('saves nothing when it is put down where it was', () => {
    const { commit } = draw(layoutOf(['a', 'top-left']))
    pickUp('a')
    press('ArrowDown', 'ArrowUp', 'Enter')
    expect(commit).not.toHaveBeenCalled()
    expect(said()).toBe('Clock put down where it was.')
  })

  it('says so when it could not be put down after all, and draws it where it was', () => {
    const { commit, redraw } = draw(layoutOf(['a', 'top-left']))
    pickUp('a')
    press('ArrowRight')
    // Another device fills the column meanwhile.
    HEIGHTS.tall = 750
    redraw(layoutOf(['a', 'top-left'], ['tall', 'middle-centre']))
    press('Enter')
    expect(commit).not.toHaveBeenCalled()
    expect(said()).toBe("Clock couldn't be put down there. It went back.")
    expect(at('a')).toEqual([20, 16])
  })

  it('asks for room by its own size when another device has changed the stack it came from', () => {
    HEIGHTS.a = 500
    HEIGHTS.tall = 500
    const { redraw } = draw(layoutOf(['b', 'top-left'], ['a', 'top-left'], ['tall', 'top-centre']))
    pickUp('a')
    redraw(layoutOf(['a', 'top-left'], ['tall', 'top-centre']))
    press('ArrowRight')
    // The middle column has 312 left: enough for what was before it in the stack, not for it.
    expect(said()).toBe('Top right.')
  })

  it('keeps what another device has saved while it is up', () => {
    const { commit, redraw } = draw(layoutOf(['a', 'top-left']))
    pickUp('a')
    press('ArrowRight')
    redraw(layoutOf(['a', 'top-left'], ['new', 'bottom-left']))
    expect(at('a')[0]).toBe(620)
    press('Enter')
    expect(order(commit.mock.calls[0]?.[0])).toEqual(['a@top-centre', 'new@bottom-left'])
  })

  it('has the area it has got to bright, not the one it came from', () => {
    draw(layoutOf(['a', 'top-left']))
    pickUp('a')
    press('ArrowRight')
    const bright = [...document.querySelectorAll<HTMLElement>('.slots__area')].map(
      ({ dataset }) => dataset.target === 'true',
    )
    expect(bright.indexOf(true)).toBe(1)
    expect(bright.filter(Boolean)).toHaveLength(1)
  })

  it('is not put down by the key that picked it up being held, nor by one an input method has', () => {
    draw(layoutOf(['a', 'top-left']))
    pickUp('a')
    fireEvent.keyDown(frameOf('a'), { key: 'Enter', repeat: true })
    fireEvent.keyDown(frameOf('a'), { isComposing: true, key: 'Enter' })
    expect(areas()).toBe(9)
  })

  it('leaves focus where the person has put it since', () => {
    const { commit, redraw } = draw(layoutOf(['a', 'top-left'], ['b', 'top-right']))
    pickUp('a')
    press('ArrowDown', 'Enter')
    act(() => frameOf('b').focus())
    redraw(commit.mock.calls[0]![0])
    expect(document.activeElement).toBe(frameOf('b'))
  })

  describe('putting it back', () => {
    const lifted = () => {
      const view = draw(layoutOf(['a', 'top-left'], ['b', 'top-right']))
      pickUp('a')
      press('ArrowDown')
      return view
    }
    const isBack = (commit: ReturnType<typeof lifted>['commit']) => {
      expect(areas()).toBe(0)
      expect(at('a')).toEqual([20, 16])
      expect(commit).not.toHaveBeenCalled()
    }

    it('Escape does, says so, and does not reach what else Escape would do', () => {
      const { commit } = lifted()
      const outer = vi.fn()
      window.addEventListener('keydown', outer)
      press('Escape')
      window.removeEventListener('keydown', outer)
      expect(outer).not.toHaveBeenCalled()
      expect(said()).toBe('Clock put back. Top left.')
      isBack(commit)
    })

    it('focus going to something else does', () => {
      const { commit } = lifted()
      act(() => frameOf('b').focus())
      expect(said()).toBe('Clock put back. Top left.')
      isBack(commit)
    })

    it('a press of the pointer does', () => {
      const { commit } = lifted()
      fireEvent.pointerDown(frameOf('a'))
      expect(said()).toBe('Clock put back. Top left.')
      isBack(commit)
    })

    it('leaving edit mode does, without a word', () => {
      const { commit } = lifted()
      fireEvent.click(screen.getByRole('button', { name: 'Done' }))
      expect(said()).toBe('')
      isBack(commit)
    })

    it('the Widget going from the Layout ends it', () => {
      const { commit, redraw } = lifted()
      redraw(layoutOf(['b', 'top-right']))
      expect(areas()).toBe(0)
      expect(commit).not.toHaveBeenCalled()
    })
  })

  it('keeps the page’s own keys from acting while a Widget is up, and lets Tab and shortcuts be', () => {
    draw(layoutOf(['a', 'top-left']))
    pickUp('a')
    const outer = vi.fn()
    window.addEventListener('keydown', outer)
    press('Delete', 'Backspace', 'e', 'o', 'a')
    expect(outer).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    press('Tab')
    fireEvent.keyDown(frameOf('a'), { ctrlKey: true, key: 'r' })
    window.removeEventListener('keydown', outer)
    expect(outer).toHaveBeenCalledTimes(2)
    expect(areas()).toBe(9)
  })

  it('does not pick up from a button on the Widget, with a held key, or where nothing can change', () => {
    draw(layoutOf(['a', 'top-left']))
    act(() => screen.getByRole('button', { name: 'Remove Clock' }).focus())
    press('Enter')
    expect(areas()).toBe(0)
    act(() => frameOf('a').focus())
    fireEvent.keyDown(frameOf('a'), { key: 'Enter', repeat: true })
    fireEvent.keyDown(frameOf('a'), { key: 'Enter', shiftKey: true })
    expect(areas()).toBe(0)
  })

  it('does not pick up on a Layout a newer version wrote', () => {
    draw(layoutOf(['a', 'top-left']), { canChange: false })
    pickUp('a')
    expect(areas()).toBe(0)
  })

  it('keeps the place it has got to when something on the page changes size', () => {
    const observers: (() => void)[] = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          observers.push(callback)
        }
        disconnect() {}
        observe() {}
      },
    )
    draw(layoutOf(['a', 'top-left']))
    pickUp('a')
    press('ArrowRight', 'ArrowRight')
    act(() => observers.forEach((callback) => callback()))
    expect(at('a')).toEqual([1220, 16])
  })

  it('scrolls a page that scrolls to where the Widget has got to', () => {
    HEIGHTS.tall = 2000
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(844)
    draw(layoutOf(['tall', 'top-right'], ['a', 'top-left']))
    const root = document.querySelector<HTMLElement>('.slots')!
    pickUp('a')
    press('ArrowDown', 'ArrowDown')
    // The page is 1232 tall, and the Widget is on its bottom edge.
    expect(said()).toBe('Bottom left.')
    expect(root.scrollTop).toBe(1232 - 844)
    press('ArrowUp', 'ArrowUp')
    expect(root.scrollTop).toBe(0)

    // And back to where it was, when it is put back from further down.
    press('ArrowDown', 'ArrowDown', 'Escape')
    expect(root.scrollTop).toBe(0)
  })

  it('scrolls across too, on a page wider than the window', () => {
    vi.stubGlobal('innerWidth', 390)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(390)
    // Three of 200 side by side need 360 and two gaps at the smallest scale: 448 with the margins.
    draw(layoutOf(['a', 'top-left'], ['b', 'top-centre'], ['c', 'top-right']))
    const root = document.querySelector<HTMLElement>('.slots')!
    pickUp('a')
    press('ArrowRight', 'ArrowRight')
    expect(said()).toBe('Top right, first of two.')
    expect(root.scrollLeft).toBeGreaterThan(0)
  })
})
