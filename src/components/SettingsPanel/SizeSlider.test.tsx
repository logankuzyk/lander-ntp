import { fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { POINTS, sizeText } from '@/settings/widgetSize'

import { SizeSlider } from './SizeSlider'

afterEach(() => vi.useRealTimers())

function draw() {
  const onSave = vi.fn()
  const onPreview = vi.fn()
  const { unmount } = render(<SizeSlider onPreview={onPreview} onSave={onSave} value={1} />)
  const slider = screen.getByRole('slider', { name: 'Size' }) as HTMLInputElement
  slider.setPointerCapture = vi.fn()
  const input = (value: number) => fireEvent.input(slider, { target: { value: String(value) } })
  return { input, onPreview, onSave, slider, unmount }
}

describe('page Size', () => {
  it.each(['pointerup', 'pointercancel', 'lostpointercapture'])(
    'previews while held and saves once on %s',
    (end) => {
      const { input, onPreview, onSave, slider } = draw()
      fireEvent.pointerDown(slider, { button: 0, pointerId: 4 })
      for (const [raw, expected] of [
        [0.76, 0.75],
        [0.91, 0.91],
        [1.01, 1],
        [1.32, 1.33],
      ] as const) {
        input(raw)
        expect(onPreview).toHaveBeenLastCalledWith(expected)
      }
      expect(onSave).not.toHaveBeenCalled()
      expect(slider.getAttribute('aria-valuetext')).toBe('Large')
      fireEvent(slider, new PointerEvent(end, { bubbles: true, pointerId: 4 }))
      expect(slider.closest('label')?.dataset.held).toBe('false')
      expect(onSave.mock.calls).toEqual([[1.33]])
    },
  )
  it.each(['settles', 'closes'])(
    'keeps keyboard steps around Medium and saves once when the panel %s',
    (end) => {
      vi.useFakeTimers()
      const { input, onPreview, onSave, unmount } = draw()
      input(0.99)
      input(1)
      input(1.01)
      expect(onPreview).toHaveBeenLastCalledWith(1.01)
      expect(onSave).not.toHaveBeenCalled()
      if (end === 'closes') unmount()
      vi.advanceTimersByTime(500)
      expect(onSave.mock.calls).toEqual([[1.01]])
    },
  )
})

it.each(['blur', 'unmount', 'timer'])('flushes the latest render on %s', (end) => {
  vi.useFakeTimers()
  const old = vi.fn(),
    save = vi.fn()
  const view = render(<SizeSlider onSave={old} value={1} />)
  const slider = screen.getByRole('slider')
  fireEvent.input(slider, { target: { value: '1.01' } })
  view.rerender(<SizeSlider onSave={save} value={1} />)
  if (end === 'blur') fireEvent.blur(slider)
  if (end === 'unmount') view.unmount()
  if (end === 'timer') vi.advanceTimersByTime(301)
  expect(save.mock.calls).toEqual([[1.01]])
  expect(old).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('snaps the Firefox mouseup input and accepts the next key immediately', () => {
  vi.useFakeTimers()
  const { input, onSave, slider } = draw()
  fireEvent.pointerDown(slider, { button: 0, pointerId: 1 })
  input(1.35)
  fireEvent.pointerUp(slider, { pointerId: 1 })
  fireEvent(slider, new PointerEvent('lostpointercapture', { pointerId: 1 }))
  input(1.35)
  expect(slider.value).toBe('1.33')
  fireEvent.keyDown(slider, { key: 'ArrowRight' })
  input(1.34)
  vi.advanceTimersByTime(700)
  expect(onSave.mock.calls).toEqual([[1.33]])
  input(1.35)
  fireEvent.keyUp(slider, { key: 'ArrowRight' })
  vi.advanceTimersByTime(301)
  expect(onSave.mock.calls).toEqual([[1.33], [1.35]])
})

it('uses the tuned sticky points for the accessible ranges', () => {
  const medium = POINTS[1]
  const original = medium.value
  try {
    Object.assign(medium, { value: 1.1 })
    expect(sizeText(1.05)).toBe('Between Small and Medium')
  } finally {
    Object.assign(medium, { value: original })
  }
})

it.each(['arrow', 'input'])(
  'accepts a separate %s after a drag without a Firefox replay',
  (kind) => {
    vi.useFakeTimers()
    const { input, onSave, slider } = draw()
    fireEvent.pointerDown(slider, { button: 0, pointerId: 1 })
    input(1.33)
    fireEvent.pointerUp(slider, { pointerId: 1 })
    if (kind === 'arrow') fireEvent.keyDown(slider, { key: 'ArrowRight' })
    else vi.advanceTimersByTime(1)
    input(1.34)
    expect(slider.value).toBe('1.34')
    if (kind === 'arrow') fireEvent.keyUp(slider, { key: 'ArrowRight' })
    vi.advanceTimersByTime(301)
    expect(onSave.mock.calls).toEqual([[1.33], [1.34]])
  },
)
