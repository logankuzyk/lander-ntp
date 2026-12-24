import { renderHook } from '@testing-library/preact'
import { describe, expect, it, vi } from 'vitest'

import { checkLayout, type Layout } from '@/layout/slots'

import { useWidgetChanges } from './useWidgetChanges'

const layoutOf = (options: Record<string, unknown> = {}) =>
  checkLayout({
    v: 2,
    widgets: [{ id: 'a', options, slot: 'top-left', type: 'clock' }],
  })

const setUp = ({ canChange = true, loaded = true, outcome = 'saved' } = {}) => {
  const commit = vi.fn(async (_next: Layout) => outcome)
  const props = (layout: Layout) => ({ canChange, commit, layout, loaded })
  const hook = renderHook(useWidgetChanges, { initialProps: props(layoutOf()) })
  const saved = () =>
    commit.mock.calls.map(([{ widgets }]) => {
      const [widget] = widgets
      return widget?.kind === 'known' && { ...widget.placed.options, size: widget.placed.size }
    })
  return {
    changes: () => hook.result.current,
    redraw: (layout: Layout) => hook.rerender(props(layout)),
    saved,
  }
}

describe('useWidgetChanges', () => {
  it('starts from the Layout as it was last drawn, with what another device changed', async () => {
    const { changes, redraw, saved } = setUp()
    redraw(layoutOf({ showDate: true }))
    await changes().changeOptions('a', { showDate: true, showSeconds: true })
    changes().changeSize('a', 'L')
    expect(saved().at(-1)).toEqual({ showDate: true, showSeconds: true, size: 'L' })
  })

  it.each([
    ['a Layout that may not be changed', { canChange: false }],
    ['a Layout that has not arrived', { loaded: false }],
  ])('saves nothing of %s', async (_name, state) => {
    const { changes, saved } = setUp(state)
    expect(await changes().changeOptions('a', { showDate: true })).toBe(false)
    changes().changeSize('a', 'L')
    expect(saved()).toEqual([])
  })

  it('saves nothing when nothing is different', async () => {
    const { changes, saved } = setUp()
    expect(await changes().changeOptions('a', {})).toBe(true)
    changes().changeSize('a', 'M')
    expect(saved()).toEqual([])
  })

  it('moves a Widget where there is room, and says so when it stays where it is', async () => {
    const { changes, saved } = setUp()
    const place = { index: 0, slot: 'top-right' as const }
    expect(changes().changePlace('a', place, () => false)).toBeNull()
    expect(changes().changePlace('a', { ...place, slot: 'top-left' }, () => true)).toBeNull()
    expect(saved()).toEqual([])
    expect(await changes().changePlace('a', place, () => true)).toBe(true)
    expect(saved()).toHaveLength(1)
  })

  it.each([
    ['a save that a later one replaced', 'superseded', true],
    ['a save that was refused', 'rejected', false],
  ])('after %s, the next change starts from the right one', async (_name, outcome, isKept) => {
    const { changes, saved } = setUp({ outcome })
    expect(await changes().changeOptions('a', { showDate: true })).toBe(isKept)
    changes().changeSize('a', 'S')
    expect(saved().at(-1)).toEqual({ ...(isKept && { showDate: true }), size: 'S' })
  })
})
