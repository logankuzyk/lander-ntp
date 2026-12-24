import { act, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { checkLayout } from '@/layout/slots'

import { Slots } from './Slots'

const PAGE = { hour12: false }
/** What the box of each Widget measures, before it is scaled. */
let natural = { height: 100, width: 200 }
/** The observers' callbacks, which a test calls as the browser would when a size changes. */
let resized: (() => void)[] = []

beforeEach(() => {
  natural = { height: 100, width: 200 }
  resized = []
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => natural.width)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => natural.height)
  vi.stubGlobal('innerWidth', 1440)
  vi.stubGlobal('innerHeight', 900)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized.push(callback)
      }
      disconnect() {}
      observe() {}
    },
  )
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const layoutOf = (...widgets: [id: string, slot: string][]) =>
  checkLayout({
    v: 2,
    widgets: widgets.map(([id, slot]) => ({ id, options: {}, slot, type: 'clock' })),
  })

const drawn = () =>
  [...document.querySelectorAll<HTMLElement>('[data-slot-item]')].map((item) => {
    const [x, y, scale] = (item.style.transform.match(/[\d.]+/g) ?? []).map(Number)
    return { id: item.dataset.slotItem, scale, x, y }
  })

describe('Slots', () => {
  it('puts each Widget in its Slot, over the Bottom bar and round the page’s own middle line', () => {
    render(
      <Slots
        layout={layoutOf(['a', 'top-left'], ['b', 'middle-centre'], ['c', 'bottom-right'])}
        page={PAGE}
      />,
    )

    expect(drawn()).toEqual([
      { id: 'a', scale: 1, x: 20, y: 16 },
      { id: 'b', scale: 1, x: 620, y: 400 },
      // 844 is the page without the 56px the Bottom bar's buttons take.
      { id: 'c', scale: 1, x: 1220, y: 844 - 16 - 100 },
    ])
  })

  it('draws a bottom stack from the top down, though its first Widget is on the bottom edge', () => {
    const layout = layoutOf(['edge', 'bottom-left'], ['above', 'bottom-left'], ['top', 'top-right'])
    render(<Slots layout={layout} page={PAGE} />)

    const [top, above, edge] = drawn()
    expect([top!.id, above!.id, edge!.id]).toEqual(['top', 'above', 'edge'])
    expect(edge!.y! - above!.y!).toBe(124)
  })

  it('scales what does not fit without measuring the scaled size, and stays put when asked again', () => {
    natural = { height: 500, width: 200 }
    render(<Slots layout={layoutOf(['a', 'top-left'], ['b', 'top-left'])} page={PAGE} />)
    const before = drawn()
    expect(before[0]!.scale).toBeCloseTo((844 - 32 - 24) / 1000)

    act(() => resized.forEach((callback) => callback()))

    expect(drawn()).toEqual(before)
  })

  it('moves the rest when a Widget’s content changes size', () => {
    render(<Slots layout={layoutOf(['a', 'top-left'], ['b', 'top-left'])} page={PAGE} />)
    expect(drawn()[1]!.y).toBe(16 + 100 + 24)

    natural = { height: 150, width: 200 }
    act(() => resized.forEach((callback) => callback()))

    expect(drawn()[1]!.y).toBe(16 + 150 + 24)
  })

  it('is as tall as its Widgets need at the smallest scale, so that the page scrolls', () => {
    natural = { height: 1000, width: 200 }
    const { container } = render(
      <Slots layout={layoutOf(['a', 'top-left'], ['b', 'top-left'])} page={PAGE} />,
    )

    const content = container.querySelector<HTMLElement>('.slots__content')
    expect(content?.style.height).toBe(`${2000 * 0.6 + 24 + 32}px`)
    expect(content?.style.visibility).toBe('visible')
  })

  it('tells what it measured, in stored order, for the Add menu to ask for room', () => {
    const onMeasure = vi.fn()
    render(<Slots layout={layoutOf(['edge', 'bottom-left'])} onMeasure={onMeasure} page={PAGE} />)

    expect(onMeasure.mock.lastCall?.[0]).toMatchObject({
      page: { height: 844, middle: 450, width: 1440 },
      stacks: { 'bottom-left': [{ height: 100, quickDial: false, width: 200 }], 'top-left': [] },
    })
  })

  it('says which are Quick dials, which share a line in a middle column', () => {
    const onMeasure = vi.fn()
    const layout = checkLayout({
      v: 2,
      widgets: [{ id: 'dial', options: {}, slot: 'bottom-centre', type: 'quick-dial' }],
    })
    render(<Slots layout={layout} onMeasure={onMeasure} page={PAGE} />)
    expect(onMeasure.mock.lastCall?.[0].stacks['bottom-centre'][0].quickDial).toBe(true)
  })

  it('does not draw a malformed Widget, and draws an unknown one as needing an update', () => {
    const layout = checkLayout({
      v: 2,
      widgets: [
        { id: 'bad', options: {}, slot: 'elsewhere', type: 'clock' },
        { id: 'new', options: {}, slot: 'top-left', type: 'timetable' },
      ],
    })
    render(<Slots layout={layout} page={PAGE} />)

    expect(drawn().map(({ id }) => id)).toEqual(['new'])
    expect(screen.getByText('Needs a newer version of Lander')).toBeTruthy()
  })
})
