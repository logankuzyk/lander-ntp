import { act, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { EditModeProvider, useEditMode } from '@/components/EditMode/useEditMode'
import { checkLayout, type Layout, type Slot } from '@/layout/slots'
import { RemovalProvider } from '@/widgetSystem/useRemoval'

import { Slots } from './Slots'

// The test DOM lays nothing out: every Widget is 200 by 100, and the page is 1440 by 844 above the
// Bottom bar. Its nine areas are 480 across and 281 down.
const HEIGHTS: Record<string, number> = {}
let reduced = false
/** Has every Widget half the size outside the middle Slot, as the clocks are. */
let bySlot = false

beforeEach(() => {
  reduced = false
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
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const top = this.classList.contains('slots__content')
      ? -(this.parentElement?.scrollTop ?? 0)
      : 0
    const height = Number.parseFloat(this.style.height) || 844
    return new DOMRect(0, top, 1440, height)
  })
  vi.stubGlobal('innerWidth', 1440)
  vi.stubGlobal('innerHeight', 900)
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }))
})

afterEach(async () => {
  // A drag swallows the click after it until the next task: not the next test's.
  await new Promise((resolve) => setTimeout(resolve, 0))
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

type Placed = [id: string, slot: Slot, type?: string]

const layoutOf = (...widgets: Placed[]) =>
  checkLayout({
    v: 2,
    widgets: widgets.map(([id, slot, type = 'clock']) => ({ id, options: {}, slot, type })),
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

const draw = (layout: Layout, { canChange = true, edit = true } = {}) => {
  const commit = vi.fn<(next: Layout) => void>()
  const tree = (of: Layout) => (
    <EditModeProvider canChange={canChange}>
      <EditButton />
      <RemovalProvider value={{ available: true, remove: () => {} }}>
        <Slots commit={commit} layout={of} page={{ hour12: false }} />
      </RemovalProvider>
    </EditModeProvider>
  )
  const view = render(tree(layout))
  if (edit) fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
  return { commit, redraw: (next: Layout) => view.rerender(tree(next)) }
}

const itemOf = (id: string) => document.querySelector<HTMLElement>(`[data-slot-item="${id}"]`)!
const at = (id: string) =>
  (itemOf(id).style.transform.match(/-?[\d.]+/g) ?? []).slice(0, 2).map(Number)
const area = (which: 'full' | 'target') =>
  [...document.querySelectorAll<HTMLElement>('.slots__area')].flatMap((one, index) =>
    one.dataset[which] === 'true' ? [index] : [],
  )

const pointer = (
  target: Element,
  type: string,
  [clientX, clientY]: [number, number],
  init: PointerEventInit = {},
) => {
  const event = new PointerEvent(type, {
    bubbles: true,
    button: 0,
    buttons: type === 'pointerup' ? 0 : 1,
    cancelable: true,
    clientX,
    clientY,
    isPrimary: true,
    pointerId: 1,
    pointerType: 'mouse',
    ...init,
  })
  act(() => {
    target.dispatchEvent(event)
  })
}

/** Presses a Widget at a point and moves to each of the others in turn, without letting go. */
const hold = (
  target: Element,
  [first, ...rest]: [number, number][],
  init: PointerEventInit = {},
) => {
  pointer(target, 'pointerdown', first!, init)
  for (const point of rest) pointer(target, 'pointermove', point, init)
}

describe('Slots, dragging a Widget', () => {
  it('follows the pointer, held by the point that was pressed', () => {
    // A stack of one in the top left is at 20, 16.
    draw(layoutOf(['a', 'top-left']))
    hold(itemOf('a'), [
      [50, 40],
      [700, 500],
    ])
    expect(at('a')).toEqual([700 - 30, 500 - 24])
  })

  it('is held by that point on a page that has shrunk, too', () => {
    // Two of 500 and a gap, in the 812 there is.
    HEIGHTS.a = 500
    HEIGHTS.b = 500
    draw(layoutOf(['a', 'top-left'], ['b', 'top-left']))
    const scale = Number(/scale\(([\d.]+)\)/.exec(itemOf('a').style.transform)?.[1])
    expect(scale).toBeLessThan(0.9)
    const [left, top] = at('a') as [number, number]
    hold(itemOf('a'), [
      [left + 60, top + 90],
      [left + 100, top + 100],
    ])
    expect(at('a')[0]).toBeCloseTo(left + 40, 1)
    expect(at('a')[1]).toBeCloseTo(top + 10, 1)
  })

  it('shows the nine areas from the start of a drag, with the one under the pointer bright', () => {
    draw(layoutOf(['a', 'top-left']))
    pointer(itemOf('a'), 'pointerdown', [50, 40])
    expect(document.querySelectorAll('.slots__area')).toHaveLength(0)

    pointer(itemOf('a'), 'pointermove', [60, 40])
    expect(document.querySelectorAll('.slots__area')).toHaveLength(9)
    expect(area('target')).toEqual([0])
    pointer(itemOf('a'), 'pointermove', [1400, 800])
    expect(area('target')).toEqual([8])
    expect(area('full')).toEqual([])
  })

  it('opens a gap where the Widget would land, and closes it when the pointer goes on', () => {
    draw(layoutOf(['a', 'top-left'], ['b', 'top-right'], ['c', 'top-right']))
    // The two on the right are at 16 and 140 down.
    expect([at('b')[1], at('c')[1]]).toEqual([16, 140])

    hold(itemOf('a'), [
      [50, 40],
      [1300, 100],
    ])
    expect([at('b')[1], at('c')[1]]).toEqual([16, 264])
    pointer(itemOf('a'), 'pointermove', [1300, 30])
    expect([at('b')[1], at('c')[1]]).toEqual([140, 264])
    pointer(itemOf('a'), 'pointermove', [700, 30])
    expect([at('b')[1], at('c')[1]]).toEqual([16, 140])
  })

  it('changes places at the middle of a Widget as it is drawn, not as soon as one is picked up', () => {
    draw(layoutOf(['a', 'top-left'], ['b', 'top-left']))
    // Held by its lower edge; the other, at 140, has its middle at 190.
    hold(itemOf('a'), [
      [50, 110],
      [50, 120],
      [50, 188],
    ])
    expect(at('b')[1]).toBe(140)
    pointer(itemOf('a'), 'pointermove', [50, 192])
    expect(at('b')[1]).toBe(16)
    // It has moved up, so it takes going past its middle there, at 66, to change back.
    pointer(itemOf('a'), 'pointermove', [50, 70])
    expect(at('b')[1]).toBe(16)
    pointer(itemOf('a'), 'pointermove', [50, 64])
    expect(at('b')[1]).toBe(140)
  })

  it('saves once, on the drop, with the Widget at that place in the stack', () => {
    const { commit } = draw(layoutOf(['a', 'top-left'], ['b', 'top-right'], ['c', 'top-right']))
    hold(itemOf('a'), [
      [50, 40],
      [700, 100],
      [1300, 100],
    ])
    expect(commit).not.toHaveBeenCalled()

    pointer(itemOf('a'), 'pointerup', [1300, 100])
    expect(commit).toHaveBeenCalledOnce()
    const next = commit.mock.calls[0]?.[0]
    expect(order(next)?.filter((one) => one?.endsWith('top-right'))).toEqual([
      'b@top-right',
      'a@top-right',
      'c@top-right',
    ])
    expect(document.querySelectorAll('.slots__area')).toHaveLength(0)
  })

  it('puts a Widget on the bottom edge when it is let go under a bottom stack', () => {
    const { commit } = draw(layoutOf(['a', 'top-left'], ['b', 'bottom-left']))
    hold(itemOf('a'), [
      [50, 40],
      [50, 830],
    ])
    pointer(itemOf('a'), 'pointerup', [50, 830])
    expect(order(commit.mock.calls[0]?.[0])).toEqual(['a@bottom-left', 'b@bottom-left'])
  })

  it('saves nothing when the Widget is let go where it was', () => {
    const { commit } = draw(layoutOf(['a', 'top-left'], ['b', 'top-left']))
    hold(itemOf('a'), [
      [50, 40],
      [900, 500],
      [60, 45],
    ])
    pointer(itemOf('a'), 'pointerup', [60, 45])
    expect(commit).not.toHaveBeenCalled()
    expect(at('a')).toEqual([20, 16])
  })

  it.each([
    ['over the Bottom bar', [700, 870]],
    ['off the side of the page', [-5, 400]],
  ] as [string, [number, number]][])('puts the Widget back when it is let go %s', (_name, away) => {
    const { commit } = draw(layoutOf(['a', 'top-left'], ['b', 'top-left']))
    hold(itemOf('a'), [[50, 40], [700, 400], away])
    expect(area('target')).toEqual([])
    // The gap it left is still there for it.
    expect(at('b')).toEqual([20, 140])

    pointer(itemOf('a'), 'pointerup', away)
    expect(commit).not.toHaveBeenCalled()
    expect(at('a')).toEqual([20, 16])
  })

  describe('a Slot with no room', () => {
    // 600 and the gap leave 188 of the 812 there is.
    const full = () => {
      HEIGHTS.a = 200
      HEIGHTS.tall = 600
      return draw(layoutOf(['a', 'top-left'], ['tall', 'top-right']))
    }

    it('is marked from the start, with every Slot of the column that is full', () => {
      full()
      hold(itemOf('a'), [
        [50, 40],
        [60, 40],
      ])
      expect(area('full')).toEqual([2, 5, 8])
    })

    it('opens no gap, and puts the Widget back', () => {
      const { commit } = full()
      hold(itemOf('a'), [
        [50, 40],
        [1300, 700],
      ])
      expect(area('target')).toEqual([8])
      expect(at('tall')[1]).toBe(16)
      pointer(itemOf('a'), 'pointerup', [1300, 700])
      expect(commit).not.toHaveBeenCalled()
      expect(at('a')).toEqual([20, 16])
    })

    it('is never the one the Widget came from, even on a page that has shrunk', () => {
      HEIGHTS.a = 500
      HEIGHTS.b = 500
      const { commit } = draw(layoutOf(['a', 'top-left'], ['b', 'top-left']))
      hold(itemOf('a'), [
        [50, 40],
        [50, 400],
      ])
      expect(area('full')).not.toContain(0)
      pointer(itemOf('a'), 'pointerup', [50, 400])
      expect(commit).not.toHaveBeenCalled()
      hold(itemOf('b'), [
        [50, 500],
        [50, 40],
      ])
      pointer(itemOf('b'), 'pointerup', [50, 40])
      expect(order(commit.mock.calls[0]?.[0])).toEqual(['b@top-left', 'a@top-left'])
    })
  })

  describe('a Slot with room at some places only', () => {
    // Between the dials the Widget makes two lines of their row, and three do not fit under `tall`.
    const dials = () => {
      HEIGHTS.tall = 500
      return draw(
        layoutOf(
          ['a', 'top-left'],
          ['tall', 'top-centre'],
          ['one', 'bottom-centre', 'quick-dial'],
          ['two', 'bottom-centre', 'quick-dial'],
        ),
      )
    }

    it.each([500, 610, 720, 830, 940])(
      'takes the Widget wherever in it the pointer is let go, as it shows (at %s)',
      (x) => {
        const { commit } = dials()
        hold(itemOf('a'), [
          [50, 40],
          [x, 700],
          [x, 780],
        ])
        expect(area('full')).not.toContain(7)
        expect(area('target')).toEqual([7])
        const gap = [at('one'), at('two')]
        pointer(itemOf('a'), 'pointerup', [x, 780])
        expect(order(commit.mock.calls[0]?.[0])).toContain('a@bottom-centre')
        // Where the page showed it, and no other place in the stack.
        expect([at('one'), at('two')]).toEqual(gap)
      },
    )
  })

  describe('a move with no button down, which is a release that has not been heard of', () => {
    const drag = (...others: Placed[]) => {
      vi.useFakeTimers()
      const page = draw(layoutOf(['a', 'top-left'], ...others))
      const clicked = vi.fn()
      const button = itemOf('a').appendChild(document.createElement('button'))
      button.addEventListener('click', clicked)
      hold(button, [
        [50, 40],
        [1300, 100],
      ])
      return { ...page, button, clicked }
    }
    afterEach(() => {
      // What a drag has left running, such as swallowing its click, is not the next test's.
      vi.advanceTimersByTime(200)
      pointer(document.body, 'pointerdown', [0, 0])
      vi.useRealTimers()
    })

    // Chrome takes the pointer from the Widget first, then sends the move.
    const signs: [string, string[]][] = [
      ['a move', ['pointermove']],
      ['the pointer being taken', ['lostpointercapture']],
      ['both', ['lostpointercapture', 'pointermove', 'pointermove']],
    ]
    const letGo = (types: string[]) => {
      for (const type of types) pointer(itemOf('a'), type, [1300, 120], { buttons: 0 })
    }
    const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms))

    it.each(signs)('waits for the release after %s: it drops, and presses nothing', (_, types) => {
      const { button, clicked, commit } = drag()
      letGo(types)
      wait(50)
      expect(area('target')).toEqual([2])
      pointer(itemOf('a'), 'pointerup', [1300, 120])
      button.click()
      wait(500)
      expect(commit).toHaveBeenCalledTimes(1)
      expect(order(commit.mock.calls[0]?.[0])).toEqual(['a@top-right'])
      expect(clicked).not.toHaveBeenCalled()
    })

    it.each(signs)('goes on after %s when the button turns out to be down', (_, types) => {
      const { commit } = drag()
      const capture = vi.spyOn(itemOf('a'), 'setPointerCapture').mockImplementation(() => {})
      letGo(types)
      wait(50)
      pointer(itemOf('a'), 'pointermove', [1300, 700])
      wait(500)
      expect(capture).toHaveBeenCalledTimes(1)
      expect(area('target')).toEqual([8])
      pointer(itemOf('a'), 'pointerup', [1300, 700])
      expect(order(commit.mock.calls[0]?.[0])).toEqual(['a@bottom-right'])
    })

    it.each(signs)('lands it where it is shown when none comes after %s', (_, types) => {
      const { button, clicked, commit } = drag()
      letGo(types)
      wait(150)
      expect(document.querySelectorAll('.slots__area')).toHaveLength(0)
      expect(order(commit.mock.calls[0]?.[0])).toEqual(['a@top-right'])
      // Its click may still come, and presses nothing. The next one does.
      pointer(itemOf('a'), 'pointerup', [1300, 120])
      button.click()
      expect(clicked).not.toHaveBeenCalled()
      expect(commit).toHaveBeenCalledTimes(1)
      pointer(button, 'pointerdown', [1300, 40])
      pointer(button, 'pointerup', [1300, 40])
      button.click()
      expect(clicked).toHaveBeenCalledTimes(1)
    })

    it('does not end the next press, which can come while it waits', () => {
      const { commit } = drag()
      letGo(['lostpointercapture'])
      wait(50)
      pointer(itemOf('a'), 'pointerdown', [1300, 40])
      expect(order(commit.mock.calls[0]?.[0])).toEqual(['a@top-right'])
      wait(500)
      pointer(itemOf('a'), 'pointermove', [50, 700])
      expect(area('target')).toEqual([6])
    })

    it('does not take the click of a press somewhere else, which can come while it waits', () => {
      const { commit } = drag()
      letGo(['lostpointercapture'])
      wait(50)
      const done = screen.getByRole('button', { name: 'Done' })
      pointer(done, 'pointerdown', [1300, 880])
      pointer(done, 'pointerup', [1300, 880])
      fireEvent.click(done)
      expect(order(commit.mock.calls[0]?.[0])).toEqual(['a@top-right'])
      expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy()
    })

    it('does not land where there is no room any more by then', () => {
      HEIGHTS.tall = 500
      const { commit } = drag(['tall', 'bottom-right'])
      expect(area('full')).not.toContain(2)
      letGo(['pointermove'])
      HEIGHTS.tall = 780
      wait(150)
      expect(commit).not.toHaveBeenCalled()
    })
  })

  describe('a press that is not a drag', () => {
    const press = (init: { by?: number; ms?: number; pointerType?: string }) => {
      draw(layoutOf(['a', 'top-left']))
      const clicked = vi.fn()
      const button = itemOf('a').appendChild(document.createElement('button'))
      button.addEventListener('click', clicked)
      const { by = 0, ms = 50, pointerType = 'mouse' } = init
      const now = vi.spyOn(Event.prototype, 'timeStamp', 'get').mockReturnValue(1000)
      pointer(button, 'pointerdown', [50, 40], { pointerType })
      pointer(button, 'pointermove', [50 + by, 40], { pointerType })
      now.mockReturnValue(1000 + ms)
      pointer(button, 'pointerup', [50 + by, 40], { pointerType })
      button.click()
      return clicked.mock.calls.length
    }

    it('presses what it is on when it is short and still', () => {
      expect(press({})).toBe(1)
      expect(press({ by: 2 })).toBe(1)
      expect(press({ by: 6, pointerType: 'touch' })).toBe(1)
    })

    it('presses nothing when it is held, or moves', async () => {
      expect(press({ by: 3 })).toBe(0)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(press({ ms: 600 })).toBe(0)
    })
  })

  describe('a Widget whose size is its Slot’s', () => {
    beforeEach(() => void (bySlot = true))

    it('is in the hand as it would be where it is over, held by the same part of it', () => {
      HEIGHTS.a = 200
      draw(layoutOf(['a', 'middle-centre']))
      // 200 by 200 in the middle, at 620, 350: held at three quarters of its width and height.
      hold(itemOf('a'), [
        [770, 500],
        [780, 500],
      ])
      expect(at('a')).toEqual([780 - 150, 500 - 150])
      pointer(itemOf('a'), 'pointermove', [300, 100])
      expect(itemOf('a').querySelector<HTMLElement>('.widget-box')?.dataset.slot).toBe('top-left')
      expect(at('a')).toEqual([300 - 75, 100 - 75])
      // And as it was, off the page, where it would be put back.
      pointer(itemOf('a'), 'pointermove', [300, 880])
      expect(at('a')).toEqual([300 - 150, 880 - 150])
    })

    it('opens the gap it needs there', () => {
      HEIGHTS.a = 200
      draw(layoutOf(['a', 'middle-centre'], ['b', 'top-left']))
      hold(itemOf('a'), [
        [720, 450],
        [60, 20],
      ])
      expect(at('b')[1]).toBe(16 + 100 + 24)
    })

    it('has room where it fits at the size it would be, and none where it would not', () => {
      HEIGHTS.a = 200
      HEIGHTS.tall = 1360
      // 680 of 812 in the top right leaves 108 below it: enough for the half of `a`, and not for all
      // of it. The middle right would be on the page's middle line, which is taken.
      const { commit } = draw(layoutOf(['a', 'middle-centre'], ['tall', 'top-right']))
      hold(itemOf('a'), [
        [720, 450],
        [1300, 760],
      ])
      expect(area('full')).toEqual([5])
      pointer(itemOf('a'), 'pointerup', [1300, 760])
      expect(order(commit.mock.calls[0]?.[0])).toEqual(['a@bottom-right', 'tall@top-right'])
    })

    it('is refused by the middle when it would be too big there', () => {
      HEIGHTS.a = 500
      HEIGHTS.b = 700
      draw(layoutOf(['a', 'top-left'], ['b', 'top-centre']))
      hold(itemOf('a'), [
        [50, 40],
        [60, 40],
      ])
      // 350 above and 24 leave 438 of the column: room for 250 of `a`, and not for 500.
      expect(area('full')).toEqual([4])
    })

    it('goes back to its size when the drag is called off', () => {
      draw(layoutOf(['a', 'middle-centre']))
      hold(itemOf('a'), [
        [720, 450],
        [60, 60],
      ])
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(itemOf('a').querySelector<HTMLElement>('.widget-box')?.dataset.slot).toBe(
        'middle-centre',
      )
      expect(at('a')).toEqual([620, 400])
    })
  })

  describe('what takes hold of a Widget', () => {
    it.each([
      ['mouse', 3, 4],
      ['pen', 3, 4],
      ['touch', 9, 10],
    ])(
      'a %s that has gone %i pixels does not, and one that has gone %i does',
      (type, less, far) => {
        draw(layoutOf(['a', 'top-left']))
        hold(
          itemOf('a'),
          [
            [50, 40],
            [50 + less, 40],
          ],
          { pointerType: type },
        )
        expect(document.querySelectorAll('.slots__area')).toHaveLength(0)
        pointer(itemOf('a'), 'pointermove', [50 + far, 40], { pointerType: type })
        expect(document.querySelectorAll('.slots__area')).toHaveLength(9)
      },
    )

    it('anything on it but its Options and × buttons', () => {
      draw(layoutOf(['a', 'top-left']))
      hold(screen.getByRole('button', { name: 'Remove Clock' }), [
        [50, 40],
        [700, 400],
      ])
      expect(document.querySelectorAll('.slots__area')).toHaveLength(0)
      pointer(document.body, 'pointerup', [700, 400])

      hold(document.querySelector('.clock__time')!, [
        [50, 40],
        [700, 400],
      ])
      expect(document.querySelectorAll('.slots__area')).toHaveLength(9)
    })

    it('not outside edit mode, on a Layout that cannot be changed, or with another button', () => {
      const { commit } = draw(layoutOf(['a', 'top-left']), { edit: false })
      hold(itemOf('a'), [
        [50, 40],
        [700, 400],
      ])
      expect(document.querySelectorAll('.slots__area')).toHaveLength(0)
      pointer(document.body, 'pointerup', [700, 400])

      fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
      hold(
        itemOf('a'),
        [
          [50, 40],
          [700, 400],
        ],
        { button: 2 },
      )
      expect(document.querySelectorAll('.slots__area')).toHaveLength(0)
      expect(commit).not.toHaveBeenCalled()
    })

    it('not a second finger', () => {
      draw(layoutOf(['a', 'top-left']))
      hold(
        itemOf('a'),
        [
          [50, 40],
          [700, 400],
        ],
        { isPrimary: false, pointerType: 'touch' },
      )
      expect(document.querySelectorAll('.slots__area')).toHaveLength(0)
    })

    it('not a menu: a finger resting on a Widget opens none, and a mouse still does', () => {
      draw(layoutOf(['a', 'top-left']))
      const menu = () => fireEvent.contextMenu(itemOf('a'))
      pointer(itemOf('a'), 'pointerdown', [50, 40], { pointerType: 'touch' })
      expect(menu()).toBe(false)
      pointer(itemOf('a'), 'pointerup', [50, 40], { pointerType: 'touch' })
      expect(menu()).toBe(true)
      pointer(itemOf('a'), 'pointerdown', [50, 40])
      expect(menu()).toBe(true)
    })

    it('not when a newer version wrote the Layout', () => {
      draw(layoutOf(['a', 'top-left']), { canChange: false })
      hold(itemOf('a'), [
        [50, 40],
        [700, 400],
      ])
      expect(document.querySelectorAll('.slots__area')).toHaveLength(0)
    })
  })

  describe('a link in a Widget', () => {
    const link = () => {
      const anchor = document.createElement('a')
      anchor.href = 'https://example.com/'
      anchor.textContent = 'A site'
      itemOf('a').firstElementChild?.append(anchor)
      return anchor
    }

    it('takes hold of the Widget like the rest of it, and does not open after the drag', () => {
      const { commit } = draw(layoutOf(['a', 'top-left']))
      const anchor = link()
      hold(anchor, [
        [50, 40],
        [1300, 100],
      ])
      pointer(anchor, 'pointerup', [1300, 100])
      const click = new MouseEvent('click', { bubbles: true, cancelable: true })
      anchor.dispatchEvent(click)

      expect(commit).toHaveBeenCalledOnce()
      expect(click.defaultPrevented).toBe(true)
    })

    it('does not open in edit mode, and does out of it', () => {
      draw(layoutOf(['a', 'top-left']))
      const anchor = link()
      expect(fireEvent.click(anchor)).toBe(false)
      expect(fireEvent.dragStart(anchor, { bubbles: true, cancelable: true })).toBe(false)

      fireEvent.click(screen.getByRole('button', { name: 'Done' }))
      // Added by hand, so a redraw may have taken it: the link is a new one.
      const again = link()
      again.addEventListener('click', (event) => {
        expect(event.defaultPrevented).toBe(false)
        event.preventDefault()
      })
      fireEvent.click(again)
      expect.assertions(3)
    })
  })

  describe('calling it off', () => {
    const lifted = () => {
      const view = draw(layoutOf(['a', 'top-left'], ['b', 'top-right']))
      hold(itemOf('a'), [
        [50, 40],
        [1300, 100],
      ])
      return view
    }
    const isBack = (commit: ReturnType<typeof lifted>['commit']) => {
      expect(document.querySelectorAll('.slots__area')).toHaveLength(0)
      expect(at('a')).toEqual([20, 16])
      expect(at('b')[1]).toBe(16)
      pointer(itemOf('a'), 'pointerup', [1300, 100])
      expect(commit).not.toHaveBeenCalled()
    }

    it('Escape puts it back, and does not reach what else Escape would do', () => {
      const { commit } = lifted()
      const outer = vi.fn()
      window.addEventListener('keydown', outer)
      fireEvent.keyDown(document.body, { key: 'Escape' })
      window.removeEventListener('keydown', outer)
      expect(outer).not.toHaveBeenCalled()
      isBack(commit)
    })

    it('a pointer the browser takes away puts it back', () => {
      const { commit } = lifted()
      pointer(itemOf('a'), 'pointercancel', [1300, 100])
      isBack(commit)
    })

    it('the Widget losing the pointer as it is taken from the page puts it back, and its text losing it does not', () => {
      const { commit } = lifted()
      pointer(document.querySelector('.clock__time')!, 'lostpointercapture', [1300, 100])
      expect(document.querySelectorAll('.slots__area')).toHaveLength(9)
      vi.spyOn(itemOf('a'), 'isConnected', 'get').mockReturnValue(false)
      pointer(itemOf('a'), 'lostpointercapture', [1300, 100])
      isBack(commit)
    })

    it('Escape is heard once: a second one is the page’s again', () => {
      lifted()
      const outer = vi.fn()
      window.addEventListener('keydown', outer)
      fireEvent.keyDown(document.body, { key: 'Escape' })
      fireEvent.keyDown(document.body, { key: 'Escape' })
      window.removeEventListener('keydown', outer)
      expect(outer).toHaveBeenCalledOnce()
    })

    it('leaving edit mode puts it back', () => {
      const { commit } = lifted()
      fireEvent.click(screen.getByRole('button', { name: 'Done' }))
      isBack(commit)
    })

    it('the Widget going from the Layout ends it', () => {
      const { commit, redraw } = lifted()
      redraw(layoutOf(['b', 'top-right']))
      expect(document.querySelectorAll('.slots__area')).toHaveLength(0)
      pointer(document.body, 'pointerup', [1300, 100])
      expect(commit).not.toHaveBeenCalled()
    })
  })

  describe('when something changes under the drag', () => {
    it('keeps what another device has saved meanwhile', () => {
      const { commit, redraw } = draw(layoutOf(['a', 'top-left']))
      hold(itemOf('a'), [
        [50, 40],
        [1300, 100],
      ])
      redraw(layoutOf(['a', 'top-left'], ['new', 'bottom-left']))
      expect(area('target')).toEqual([2])
      pointer(itemOf('a'), 'pointerup', [1300, 100])
      expect(order(commit.mock.calls[0]?.[0])).toEqual(['a@top-right', 'new@bottom-left'])
    })

    it('saves nothing over it when the Widget is let go where it was', () => {
      const { commit, redraw } = draw(layoutOf(['a', 'top-left']))
      hold(itemOf('a'), [
        [50, 40],
        [60, 45],
      ])
      redraw(layoutOf(['a', 'top-left'], ['new', 'bottom-left']))
      pointer(itemOf('a'), 'pointerup', [60, 45])
      expect(commit).not.toHaveBeenCalled()
    })

    it('goes on from where another device has put the Widget', () => {
      const { commit, redraw } = draw(layoutOf(['a', 'top-left']))
      hold(itemOf('a'), [
        [50, 40],
        [1300, 100],
      ])
      redraw(layoutOf(['a', 'top-right']))
      pointer(itemOf('a'), 'pointerup', [1300, 100])
      expect(commit).not.toHaveBeenCalled()
      expect(at('a')).toEqual([1220, 16])
    })

    it('does not drop where there is no room any more, though the pointer has been still', () => {
      HEIGHTS.tall = 500
      const { commit } = draw(layoutOf(['a', 'top-left'], ['tall', 'top-right']))
      hold(itemOf('a'), [
        [50, 40],
        [1300, 700],
      ])
      HEIGHTS.tall = 780
      pointer(itemOf('a'), 'pointerup', [1300, 700])
      expect(commit).not.toHaveBeenCalled()
      expect(at('a')).toEqual([20, 16])
    })
  })

  it('takes a second drag at once, from where the first one left the Widget', () => {
    const { commit, redraw } = draw(layoutOf(['a', 'top-left']))
    hold(itemOf('a'), [
      [50, 40],
      [1300, 100],
    ])
    pointer(itemOf('a'), 'pointerup', [1300, 100])
    redraw(commit.mock.calls[0]![0])
    expect(at('a')).toEqual([1220, 16])

    hold(itemOf('a'), [
      [1250, 40],
      [1250, 800],
    ])
    expect(at('a')).toEqual([1220, 776])
    pointer(itemOf('a'), 'pointerup', [1250, 800])
    expect(order(commit.mock.calls[1]?.[0])).toEqual(['a@bottom-right'])
  })

  it('glides to where it lands, and is there at once under reduced motion', () => {
    const animate = vi.fn()
    HTMLElement.prototype.animate = animate
    try {
      draw(layoutOf(['a', 'top-left']))
      const drop = () => {
        hold(itemOf('a'), [
          [50, 40],
          [700, 860],
        ])
        pointer(itemOf('a'), 'pointerup', [700, 860])
      }
      drop()
      expect(animate).toHaveBeenCalledOnce()
      expect(animate.mock.calls[0]?.[0]).toEqual([
        { transform: 'translate(670px, 836px) scale(1)' },
        { transform: 'translate(20px, 16px) scale(1)' },
      ])
      expect(animate.mock.calls[0]?.[1]).toMatchObject({ duration: 160 })

      reduced = true
      drop()
      expect(animate).toHaveBeenCalledOnce()
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, 'animate')
    }
  })

  it('does not scroll a page that has nothing more to show', () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame))
    vi.stubGlobal('cancelAnimationFrame', () => {})
    draw(layoutOf(['a', 'top-left']))
    const root = document.querySelector<HTMLElement>('.slots')!
    hold(itemOf('a'), [
      [50, 40],
      [50, 830],
    ])
    act(() => frames.splice(0).forEach((frame) => frame(0)))
    expect(root.dataset.scrolls).toBe('false')
    expect(root.scrollTop).toBe(0)
  })

  it('scrolls a page that scrolls while the Widget is held near its foot, and keeps it under the pointer', () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame))
    vi.stubGlobal('cancelAnimationFrame', () => {})
    HEIGHTS.a = 100
    HEIGHTS.tall = 2000
    draw(layoutOf(['a', 'top-left'], ['tall', 'top-right']))
    const root = document.querySelector<HTMLElement>('.slots')!
    hold(itemOf('a'), [
      [50, 40],
      [50, 830],
    ])
    expect(root.dataset.scrolls).toBe('true')
    const before = at('a')[1]!
    act(() => frames.splice(0).forEach((frame) => frame(0)))
    expect(root.scrollTop).toBeGreaterThan(0)
    expect(at('a')[1]).toBeCloseTo(before + root.scrollTop, 1)

    pointer(itemOf('a'), 'pointermove', [50, 400])
    const still = root.scrollTop
    act(() => frames.splice(0).forEach((frame) => frame(0)))
    expect(root.scrollTop).toBe(still)
  })
})
